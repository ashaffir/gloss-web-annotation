import { groupAnnotationPages } from './annotation-index.js';
import { blobToDataUrl, dataUrlToBlob, SCREENSHOT_MAX_BYTES, screenshotFileIds } from './images.js';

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
    this.folder = null;
  }

  async privateFolder(create = false) {
    if (this.privateId === undefined) this.privateId = (await this.drive.findPrivateFolder(this.workspace))?.id || null;
    if (!this.privateId && create) this.privateId = (await this.drive.createPrivateFolder(this.workspace)).id;
    return this.privateId;
  }

  async sharedFolder() {
    if (!this.folder) this.folder = await this.drive.getFolder(this.workspace);
    return this.folder;
  }

  async contents(folder, props, shared, urlHash = '') {
    if (!folder) return [];
    const files = (await this.drive.listAnnotationFiles(folder, props)).filter((file) => file.properties?.urlHash || file.properties?.glossKind === 'shared-author');
    const contents = await Promise.all(files.map(async (file) => ({ ...await this.read(file), shared })));
    return contents.map((content) => {
      if (!urlHash) return content;
      return Array.isArray(content.pages) ? { ...content, pages: content.pages.filter((page) => page.urlHash === urlHash) }
        : content.urlHash === urlHash ? content : null;
    }).filter(Boolean);
  }

  async visiblePages(props = {}) {
    const folder = await this.sharedFolder();
    const sharedProps = props.userEmail ? { userEmail: props.userEmail } : {};
    if (folder.properties?.glossFormat === '2') sharedProps.glossKind = 'shared-author';
    else if (props.urlHash) sharedProps.urlHash = props.urlHash;
    const [shared, privateNotes] = await Promise.all([
      this.contents(this.workspace, sharedProps, true, props.urlHash),
      this.privateFolder().then((folder) => this.contents(folder, { ...props, userEmail: this.user.email }, false)),
    ]);
    return groupAnnotationPages([...privateNotes, ...shared]);
  }

  async bucket(page, shared, create = false) {
    if (shared && (await this.sharedFolder()).properties?.glossUpgradeState) throw error('Workspace upgrade is in progress. Try again when it finishes.', 'workspace-upgrade');
    if (shared && (await this.sharedFolder()).properties?.glossFormat === '2') return this.sharedBucket(page);
    const folder = shared ? this.workspace : await this.privateFolder(create);
    const files = folder ? await this.drive.listAnnotationFiles(folder, { urlHash: page.urlHash, userEmail: this.user.email }) : [];
    const file = files[0];
    const data = file ? await this.drive.readJson(file.id) : null;
    return { folder, file, data, legacy: shared, annotations: Array.isArray(data?.annotations) ? data.annotations : [] };
  }

  async sharedBucket(page) {
    const folder = await this.sharedFolder();
    const key = await this.drive.authorProperty(this.user.email);
    const registered = folder.properties?.[key];
    let file;
    if (registered) {
      try { file = await this.drive.getFile(registered); }
      catch (err) {
        if (err.status === 403 || err.status === 404) throw error('Authorize your shared notes from Workspace access first.', 'shared-access');
        throw err;
      }
      if (!file.parents?.includes(this.workspace) || file.properties?.glossKind !== 'shared-author' || file.properties.userEmail !== this.user.email) {
        throw error('The registered shared-notes file is invalid.', 'bad-workspace');
      }
    } else {
      [file] = await this.drive.listAnnotationFiles(this.workspace, { glossKind: 'shared-author', userEmail: this.user.email });
    }
    const data = file ? await this.drive.readJson(file.id) : null;
    const pages = Array.isArray(data?.pages) ? data.pages : [];
    return { folder: this.workspace, file, data, pages, shared: true, key, registered: registered === file?.id,
      annotations: pages.find((entry) => entry.url === page.url)?.annotations || [] };
  }

  async accessInfo() {
    const folder = await this.sharedFolder();
    const files = await this.drive.listAnnotationFiles(this.workspace, { glossKind: 'shared-author' });
    const available = new Set(files.map((file) => file.id));
    const ids = Object.entries(folder.properties || {}).filter(([key]) => key.startsWith('glossAuthor_')).map(([, id]) => id);
    return { name: folder.name, canUpgrade: !!folder.ownedByMe, needsUpgrade: folder.properties?.glossFormat !== '2',
      missingFileIds: [...new Set(ids)].filter((id) => !available.has(id)), accessibleAuthors: files.length };
  }

  owns(annotation, bucket) {
    const email = annotation?.creator?.email || bucket.data?.user?.email || '';
    return email.toLowerCase() === this.user.email.toLowerCase();
  }

  async write(bucket, page, annotations) {
    const stored = annotations.map(({ shared, ...annotation }) => annotation);
    const data = bucket.shared ? {
      version: 2, workspaceId: this.workspace, user: this.user,
      pages: [...bucket.pages.filter((entry) => entry.url !== page.url),
        ...(stored.length ? [{ url: page.url, title: page.title || bucket.data?.title || '', urlHash: page.urlHash, annotations: stored }] : [])],
    } : {
      version: 1, url: page.url, title: page.title || bucket.data?.title || '', urlHash: page.urlHash, user: this.user,
      annotations: stored,
    };
    if (!bucket.file && !stored.length) return;
    if (!bucket.folder) bucket.folder = await this.privateFolder(true);
    const properties = bucket.shared ? { glossKind: 'shared-author', userEmail: this.user.email } : { urlHash: page.urlHash, userEmail: this.user.email };
    const name = bucket.shared ? `gloss-shared__${this.user.email}.json` : `${page.urlHash}__${this.user.email}.json`;
    if (bucket.shared && bucket.file && !bucket.registered) {
      await this.drive.updateFolderProperties(this.workspace, { [bucket.key]: bucket.file.id });
      bucket.registered = true;
    }
    const created = !bucket.file;
    const file = bucket.file
      ? await this.drive.updateJson(bucket.file.id, data)
      : await this.drive.createJson(bucket.folder, name, properties, data);
    bucket.file = file;
    this.changed(file);
    if (created && bucket.shared) {
      try {
        await this.drive.updateFolderProperties(this.workspace, { [bucket.key]: file.id });
        bucket.registered = true;
        this.folder.properties = { ...this.folder.properties, [bucket.key]: file.id };
      } catch (err) {
        await this.drive.trashFile(file.id);
        bucket.file = null;
        throw err;
      }
    }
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

  async copyImages(annotation, folder, copied, shared = false, sourceFolder = '') {
    const replacements = new Map();
    const bodies = Array.isArray(annotation.body) ? annotation.body : [annotation.body];
    for (const body of bodies.filter((body) => body?.type === 'Image')) {
      if (replacements.has(body.id)) continue;
      const id = /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)\/view$/.exec(body.id || '')?.[1];
      if (!id && !body.id?.startsWith('data:')) continue;
      let blob;
      if (id) {
        const metadata = await this.drive.getFile(id);
        if (sourceFolder && !metadata.parents?.includes(sourceFolder)) throw error('The screenshot is outside this annotation’s storage folder.', 'bad-image');
        blob = await this.drive.readBlob(id);
      } else {
        blob = dataUrlToBlob(body.id);
      }
      if (!['image/jpeg', 'image/png'].includes(blob.type) || blob.size > SCREENSHOT_MAX_BYTES) throw error('Invalid screenshot.', 'bad-image');
      if (shared) {
        replacements.set(body.id, await blobToDataUrl(blob));
      } else {
        const file = await this.drive.createBinary(folder, `screenshot__${annotation.id.replace(/^urn:uuid:/, '')}.${blob.type === 'image/png' ? 'png' : 'jpg'}`,
          { glossKind: 'screenshot', annotationId: annotation.id }, blob);
        replacements.set(body.id, `https://drive.google.com/file/d/${file.id}/view`);
        copied.push(file.id);
      }
    }
    const replace = (body) => body?.type === 'Image' && replacements.has(body.id) ? { ...body, id: replacements.get(body.id) } : body;
    return { ...annotation, body: Array.isArray(annotation.body) ? annotation.body.map(replace) : replace(annotation.body) };
  }

  async setShared(page, id, shared) {
    if (typeof shared !== 'boolean') throw error('Invalid sharing state.', 'bad-request');
    const [source, destination] = await Promise.all([this.bucket(page, !shared), this.bucket(page, shared)]);
    if (shared && destination.legacy) throw error('Upgrade this workspace from Workspace access before sharing new notes.', 'workspace-upgrade');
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
      saved = { ...await this.copyImages(annotation, destination.folder, copied, shared, source.folder), modified: new Date().toISOString() };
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
