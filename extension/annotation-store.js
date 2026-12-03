import { groupAnnotationPages } from './annotation-index.js';
import { screenshotFileIds } from './images.js';

function error(message, code) {
  return Object.assign(new Error(message), { code });
}

export class AnnotationStore {
  constructor(drive, workspace, user, { read = (file) => drive.readJson(file.id), changed = () => {} } = {}) {
    this.drive = drive;
    this.workspace = workspace;
    this.user = user;
    this.read = read;
    this.changed = changed;
    this.privateId = undefined;
  }

  async privateFolder(create = false) {
    if (this.privateId === undefined) this.privateId = (await this.drive.findPrivateFolder(this.workspace))?.id || null;
    if (!this.privateId && create) this.privateId = (await this.drive.createPrivateFolder(this.workspace)).id;
    return this.privateId;
  }

  async contents(folder, props, shared) {
    if (!folder) return [];
    const files = (await this.drive.listAnnotationFiles(folder, props)).filter((file) => file.properties?.urlHash);
    return Promise.all(files.map(async (file) => ({ ...await this.read(file), shared })));
  }

  async visiblePages(props = {}) {
    const [shared, privateNotes] = await Promise.all([
      this.contents(this.workspace, props, true),
      this.privateFolder().then((folder) => this.contents(folder, { ...props, userEmail: this.user.email }, false)),
    ]);
    return groupAnnotationPages([...privateNotes, ...shared]);
  }

  async bucket(page, shared, create = false) {
    const folder = shared ? this.workspace : await this.privateFolder(create);
    const files = folder ? await this.drive.listAnnotationFiles(folder, { urlHash: page.urlHash, userEmail: this.user.email }) : [];
    const file = files[0];
    const data = file ? await this.drive.readJson(file.id) : null;
    return { folder, file, data, annotations: Array.isArray(data?.annotations) ? data.annotations : [] };
  }

  owns(annotation, bucket) {
    const email = annotation?.creator?.email || bucket.data?.user?.email || '';
    return email.toLowerCase() === this.user.email.toLowerCase();
  }

  async write(bucket, page, annotations) {
    const data = {
      version: 1, url: page.url, title: page.title || bucket.data?.title || '', urlHash: page.urlHash, user: this.user,
      annotations: annotations.map(({ shared, ...annotation }) => annotation),
    };
    if (!bucket.file && !data.annotations.length) return;
    if (!bucket.folder) bucket.folder = await this.privateFolder(true);
    const file = bucket.file
      ? await this.drive.updateJson(bucket.file.id, data)
      : await this.drive.createJson(bucket.folder, `${page.urlHash}__${this.user.email}.json`, { urlHash: page.urlHash, userEmail: this.user.email }, data);
    bucket.file = file;
    this.changed(file);
  }

  async add(page, annotation) {
    const bucket = await this.bucket(page, false, true);
    const saved = { ...annotation, creator: this.user };
    await this.write(bucket, page, [...bucket.annotations.filter((a) => a.id !== saved.id), saved]);
    return { ...saved, shared: false };
  }

  async trashImages(ids) {
    for (const id of new Set(ids)) {
      try {
        await this.drive.trashFile(id);
      } catch (err) {
        console.warn('Screenshot cleanup failed:', err.message);
      }
    }
  }

  async copyImages(annotation, folder, copied) {
    const replacements = new Map();
    for (const id of new Set(screenshotFileIds(annotation))) {
      const blob = await this.drive.readBlob(id);
      const file = await this.drive.createBinary(folder, `screenshot__${annotation.id.replace(/^urn:uuid:/, '')}.jpg`,
        { glossKind: 'screenshot', annotationId: annotation.id }, blob);
      replacements.set(`https://drive.google.com/file/d/${id}/view`, `https://drive.google.com/file/d/${file.id}/view`);
      copied.push(file.id);
    }
    const replace = (body) => body?.type === 'Image' && replacements.has(body.id) ? { ...body, id: replacements.get(body.id) } : body;
    return { ...annotation, body: Array.isArray(annotation.body) ? annotation.body.map(replace) : replace(annotation.body) };
  }

  async setShared(page, id, shared) {
    if (typeof shared !== 'boolean') throw error('Invalid sharing state.', 'bad-request');
    const [source, destination] = await Promise.all([this.bucket(page, !shared), this.bucket(page, shared)]);
    const annotation = source.annotations.find((a) => a.id === id);
    if (!annotation) {
      const existing = destination.annotations.find((a) => a.id === id);
      if (existing && this.owns(existing, destination)) return { ...existing, shared };
      throw error('Only the author can change this annotation’s sharing.', 'forbidden');
    }
    if (!this.owns(annotation, source)) throw error('Only the author can change this annotation’s sharing.', 'forbidden');
    if (!destination.folder) destination.folder = await this.privateFolder(true);
    const copied = [];
    let destinationWritten = false;
    let saved;
    try {
      saved = { ...await this.copyImages(annotation, destination.folder, copied), modified: new Date().toISOString() };
      await this.write(destination, page, [...destination.annotations.filter((a) => a.id !== id), saved]);
      destinationWritten = true;
      await this.write(source, page, source.annotations.filter((a) => a.id !== id));
    } catch (err) {
      if (destinationWritten) {
        try {
          await this.write(destination, page, destination.annotations);
        } catch {
          throw error('Sharing could not finish. Refresh to check the saved state before trying again.', 'sharing-incomplete');
        }
      }
      await this.trashImages(copied);
      throw err;
    }
    await this.trashImages([...screenshotFileIds(annotation),
      ...destination.annotations.filter((a) => a.id === id).flatMap(screenshotFileIds)]);
    return { ...saved, shared };
  }

  async remove(page, id) {
    const buckets = await Promise.all([this.bucket(page, false), this.bucket(page, true)]);
    const matches = buckets.filter((bucket) => bucket.annotations.some((a) => a.id === id));
    if (!matches.length || matches.some((bucket) => !this.owns(bucket.annotations.find((a) => a.id === id), bucket))) {
      throw error('Only the author can delete this annotation.', 'forbidden');
    }
    const written = [];
    try {
      for (const bucket of matches) {
        await this.write(bucket, page, bucket.annotations.filter((a) => a.id !== id));
        written.push(bucket);
      }
    } catch (err) {
      for (const bucket of written) await this.write(bucket, page, bucket.annotations);
      throw err;
    }
    await this.trashImages(matches.flatMap((bucket) => bucket.annotations.filter((a) => a.id === id).flatMap(screenshotFileIds)));
  }
}
