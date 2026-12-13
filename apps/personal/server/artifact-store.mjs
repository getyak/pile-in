import { constants, mkdirSync, realpathSync, lstatSync, existsSync, readdirSync, readFileSync, openSync, writeFileSync, fsyncSync, closeSync, renameSync, unlinkSync, rmSync, readSync, readlinkSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { APIError, id, now, digest } from './store.mjs';
import { t } from './i18n.mjs';

const fail = (status, code, message) => { throw new APIError(status, code, message); };
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(value);
const same = isDeepStrictEqual;
const mediaType = path => path.endsWith('.html') ? 'text/html' : path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : path.endsWith('.svg') ? 'image/svg+xml' : 'text/plain';
function documentPaths(files, setupBriefHash) {
  const paths = Object.keys(files).filter(path => path !== 'brief.md' || files[path].sha256 !== setupBriefHash);
  return paths.length === 1 ? paths : paths.filter(path => files[path].mediaType === 'text/plain');
}

function directory(path) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory() || realpathSync(path).normalize('NFC') !== path.normalize('NFC')) fail(400, 'invalid_path', t('serverrun.artifact.path.directoryLink'));
}
export function validateArtifactPath(relative) {
  if (typeof relative !== 'string' || !relative || relative.length > 240 || relative.includes('\\') || relative.includes('\0') || relative.startsWith('/') || relative.includes(':')) fail(400, 'invalid_path', t('serverrun.artifact.path.relativeRequired'));
  const parts = relative.split('/');
  if (parts.some(part => !part || ['.', '..', '.git', 'node_modules', '__proto__', 'constructor', 'prototype'].includes(part))) fail(400, 'invalid_path', t('serverrun.artifact.path.reservedName'));
  return parts;
}
function safePath(root, relative, createParents = false) {
  const parts = validateArtifactPath(relative);
  directory(root);
  let path = root;
  for (const part of parts.slice(0, -1)) {
    path = join(path, part);
    if (createParents) directory(path);
    else if (existsSync(path) && (lstatSync(path).isSymbolicLink() || !lstatSync(path).isDirectory())) fail(400, 'invalid_path', t('serverrun.artifact.path.linkOrDirectory'));
  }
  path = join(path, parts.at(-1));
  if (existsSync(path)) {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) fail(400, 'invalid_path', t('serverrun.artifact.path.linkOrHardlink'));
  }
  return path;
}
// Directory fsync is a POSIX durability step. Windows opens a directory but rejects fsync on it
// (EPERM), which would fail every artifact write.
export const syncParentDirectory = (directory, platform = process.platform, fsync = fsyncSync) => {
  if (platform === 'win32') return;
  const handle = openSync(directory, constants.O_RDONLY);
  try { fsync(handle); } finally { closeSync(handle); }
};
function atomic(path, bytes) {
  const temporary = `${path}.tmp_${randomUUID()}`;
  const fd = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(temporary, path);
  syncParentDirectory(dirname(path));
}
function scan(root, { strict = true } = {}) {
  directory(root);
  const files = {}; let total = 0;
  const visit = (path, prefix = '') => {
    for (const name of readdirSync(path).sort()) {
      const relative = (prefix ? `${prefix}/${name}` : name).normalize('NFC'), absolute = join(path, name), stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) { if (strict) fail(400, 'invalid_path', t('serverrun.artifact.path.containsLink')); files[relative] = { type: 'link', sha256: digest(readlinkSync(absolute)) }; continue; }
      if (stat.isDirectory()) { if (strict) safePath(root, `${relative}/.path-check`); visit(absolute, relative); }
      else {
        if (!strict) {
          if (!stat.isFile()) { files[relative] = { type: 'special', size: stat.size }; continue; }
          const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(65536), fd = openSync(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
          try { let count; while ((count = readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, count)); } finally { closeSync(fd); }
          files[relative] = { sha256: hash.digest('hex'), size: stat.size, mediaType: mediaType(relative), ...(stat.nlink !== 1 ? { hardLinks: stat.nlink } : {}) }; continue;
        }
        safePath(root, relative);
        if (stat.size > 1_048_576) fail(413, 'file_limit', t('serverrun.artifact.file.tooLarge'));
        const bytes = readFileSync(absolute);
        total += bytes.length;
        if (Object.keys(files).length >= 256 || total > 33_554_432) fail(413, 'artifact_limit', t('serverrun.artifact.limit.exceeded'));
        if (!Buffer.from(bytes.toString('utf8')).equals(bytes)) fail(400, 'invalid_content', t('serverrun.artifact.encoding.utf8Only'));
        files[relative] = { sha256: digest(bytes), size: bytes.length, mediaType: mediaType(relative) };
      }
    }
  };
  visit(root); return files;
}

/** Immutable content with checked CAS integration; current/ is a protected projection. */
export class ArtifactStore {
  constructor(store, { authorize = () => fail(403, 'permission_required', t('serverrun.artifact.permission.required')) } = {}) {
    this.store = store; this.base = realpathSync(store.dataDir); this.authorize = authorize;
    this.recover();
  }
  root(artifactId) {
    if (!validId(artifactId) || !artifactId.startsWith('aw_')) fail(400, 'invalid_path', t('serverrun.artifact.id.invalid'));
    const parent = join(this.base, 'artifacts'); directory(parent);
    const root = join(parent, artifactId); directory(root); return root;
  }
  create({ title, kind }, context) {
    this.authorize(context, 'create');
    if (typeof title !== 'string' || !title.trim() || title.length > 120 || !['document', 'website'].includes(kind)) fail(400, 'invalid_artifact', t('serverrun.artifact.create.invalid'));
    const artifact = { id: id('aw'), title: title.trim(), kind, ownerId: 'self', headRevisionId: null, deliveredRevisionId: null, acceptedRevisionId: null, currentRevisionId: null,
      materializationState: 'clean', status: 'active', version: 1, createdAt: now(), updatedAt: now() };
    const root = this.root(artifact.id);
    for (const part of ['current', 'objects', 'revisions', 'local-backups']) directory(join(root, part));
    directory(join(root, 'objects', 'sha256'));
    this.store.put('workspace_artifact', artifact); this.project(artifact); return artifact;
  }
  project(artifact) { atomic(join(this.root(artifact.id), 'manifest.json'), JSON.stringify(artifact, null, 2)); }
  revision(artifactId, revisionId) {
    if (!revisionId) return { id: null, artifactId, files: {} };
    const revision = this.store.require('artifact_revision', revisionId);
    if (revision.artifactId !== artifactId) fail(404, 'not_found', t('serverrun.artifact.revision.notFound'));
    const manifest = JSON.parse(readFileSync(safePath(join(this.root(artifactId), 'revisions', revisionId), 'manifest.json'), 'utf8'));
    if (digest(JSON.stringify(manifest)) !== revision.manifestHash) fail(500, 'artifact_corrupted', t('serverrun.artifact.revision.manifestInvalid'));
    return { ...revision, ...manifest };
  }
  legacySetupBriefHash(artifactId) {
    return this.store.list('artifact_contribution').find(item => item.artifactId === artifactId && item.state === 'integrated'
      && !item.baseRevisionId && item.contactId === 'self' && item.runId?.startsWith('initial_collaboration_'))?.changes['brief.md']?.after?.sha256 ?? null;
  }
  documentPresentation(revision, legacyBriefHash) {
    const setupBriefHash = revision.setupBriefHash ?? (revision.setupBriefHash === undefined && revision.files['brief.md']
      ? (legacyBriefHash === undefined ? this.legacySetupBriefHash(revision.artifactId) : legacyBriefHash) : null);
    const paths = documentPaths(revision.files, setupBriefHash);
    const entryPath = revision.entryPath === undefined && revision.setupBriefHash === undefined && paths.length === 1 ? paths[0] : revision.entryPath;
    return { entryPath: paths.includes(entryPath) ? entryPath : null, paths };
  }
  object(artifactId, hash) {
    if (!/^[a-f0-9]{64}$/.test(hash || '')) fail(500, 'artifact_corrupted', t('serverrun.artifact.file.hashInvalid'));
    const objects = join(this.root(artifactId), 'objects'); directory(objects);
    const root = join(objects, 'sha256'); directory(root); return safePath(root, hash);
  }
  bytes(artifactId, file) {
    const bytes = readFileSync(this.object(artifactId, file.sha256));
    if (bytes.length !== file.size || digest(bytes) !== file.sha256) fail(500, 'artifact_corrupted', t('serverrun.artifact.file.readbackInvalid'));
    return bytes;
  }
  readPreviewBytes(artifactId, file, limit) {
    const fd = openSync(this.object(artifactId, file.sha256), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const prefix = Buffer.alloc(Math.min(file.size, limit));
      return prefix.subarray(0, readSync(fd, prefix));
    } finally { closeSync(fd); }
  }
  captureRead(result) {
    return { ...result, files: result.files.map(({ text, ...file }) => {
      if (text !== undefined) {
        const bytes = Buffer.from(text); if (digest(bytes) !== file.sha256) fail(500, 'artifact_corrupted', t('serverrun.artifact.read.snapshotMismatch'));
        const target = this.object(result.artifactId, file.sha256); if (!existsSync(target)) atomic(target, bytes); this.bytes(result.artifactId, file);
      }
      return file;
    }) };
  }
  replayRead(result, context) {
    for (const file of result.files) this.authorize(context, 'read', result.artifactId, file.path, result.revisionId);
    return result.contentOmitted ? result : { ...result, files: result.files.map(file => ({ ...file, text: this.bytes(result.artifactId, file).toString('utf8') })) };
  }
  read(artifactId, revisionId, context, paths) {
    this.authorize(context, 'read', artifactId, undefined, revisionId);
    const revision = this.revision(artifactId, revisionId), names = paths || Object.keys(revision.files);
    if (!Array.isArray(names) || names.length > 256) fail(400, 'invalid_request', t('serverrun.artifact.read.scopeInvalid'));
    const files = names.map(path => {
      if (typeof path === 'string') path = path.normalize('NFC');
      validateArtifactPath(path);
      this.authorize(context, 'read', artifactId, path, revisionId);
      const file = Object.hasOwn(revision.files, path) && revision.files[path]; if (!file) fail(404, 'not_found', t('serverrun.artifact.read.fileMissing'));
      return { path, ...file, text: this.bytes(artifactId, file).toString('utf8') };
    });
    if (context.stageId) {
      const stage = this.ownStage(context.stageId, context);
      if (stage.artifactId !== artifactId || stage.baseRevisionId !== revisionId) fail(409, 'stale_revision', t('serverrun.artifact.read.revisionMismatch'));
      for (const file of files) stage.readSet[file.path] = file.sha256;
      this.store.put('artifact_stage', stage);
    }
    return { revision, files };
  }
  ownStage(stageId, context) {
    const stage = this.store.require('artifact_stage', stageId);
    if (stage.contactId !== context.contactId || stage.runId !== context.runId) fail(403, 'step_not_owned', t('serverrun.artifact.stage.notOwned'));
    this.authorize(context, 'write', stage.artifactId); return stage;
  }
  readStage(stageId, context, paths) {
    const stage = this.ownStage(stageId, context), current = scan(stage.directory), base = this.revision(stage.artifactId, stage.baseRevisionId), names = paths || Object.keys(current);
    if (!Array.isArray(names) || names.length > 256) fail(400, 'invalid_request', t('serverrun.artifact.read.scopeInvalid'));
    const files = names.map(path => {
      if (typeof path === 'string') path = path.normalize('NFC');
      this.authorize(context, 'read', stage.artifactId, path, stage.baseRevisionId);
      const file = current[path]; if (!file) fail(404, 'not_found', t('serverrun.artifact.stage.fileMissing'));
      if (base.files[path]?.sha256 === file.sha256) stage.readSet[path] = file.sha256;
      return { path, ...file, text: readFileSync(safePath(stage.directory, path), 'utf8') };
    });
    this.store.put('artifact_stage', stage); return { baseRevisionId: stage.baseRevisionId, files };
  }
  stage(artifactId, stepId, baseRevisionId, context) {
    this.authorize(context, 'write', artifactId);
    if (!validId(stepId)) fail(400, 'invalid_path', t('serverrun.artifact.stage.stepInvalid'));
    const stageId = `stage_${stepId}`, previous = this.store.get('artifact_stage', stageId);
    if (previous) {
      const existing = this.ownStage(stageId, context);
      if (existing.artifactId !== artifactId || existing.baseRevisionId !== baseRevisionId) fail(409, 'stale_revision', t('serverrun.artifact.stage.boundElsewhere'));
      return existing;
    }
    const revision = this.revision(artifactId, baseRevisionId), parent = join(this.base, 'workspaces'); directory(parent);
    const stageRoot = join(parent, stageId); directory(stageRoot); const tree = join(stageRoot, 'tree'); directory(tree);
    for (const [path, file] of Object.entries(revision.files)) {
      this.authorize(context, 'read', artifactId, path, baseRevisionId);
      atomic(safePath(tree, path, true), this.bytes(artifactId, file));
    }
    const inputs = [...new Set(['brief.md', 'decisions.md', ...(context.mandatoryPaths || [])])];
    if (inputs.length > 256) fail(400, 'invalid_request', t('serverrun.artifact.stage.inputLimit'));
    const mandatoryInputs = Object.fromEntries(inputs.map(path => {
      safePath(tree, path); this.authorize(context, 'read', artifactId, path, baseRevisionId);
      return [path, revision.files[path]?.sha256 || null];
    }));
    return this.store.put('artifact_stage', { id: stageId, artifactId, stepId, baseRevisionId, contactId: context.contactId, runId: context.runId, directory: tree, readSet: {}, mandatoryInputs, createdAt: now() });
  }
  write(stageId, { path, text, expectedHash }, context) {
    if (typeof path === 'string') path = path.normalize('NFC');
    const stage = this.ownStage(stageId, context); this.authorize(context, 'write', stage.artifactId, path);
    const absolute = safePath(stage.directory, path, true), actual = existsSync(absolute) ? digest(readFileSync(absolute)) : null;
    if (expectedHash !== actual) fail(409, 'file_conflict', t('serverrun.artifact.write.conflict'));
    if (text === null) { if (existsSync(absolute)) unlinkSync(absolute); }
    else {
      if (typeof text !== 'string' || Buffer.byteLength(text) > 1_048_576) fail(413, 'file_limit', t('serverrun.artifact.write.tooLarge'));
      atomic(absolute, this.store.vault.redactString(text));
    }
    const files = scan(stage.directory);
    return { path, file: files[path] || null };
  }
  submit(stageId, context, { entryPath } = {}) {
    const stage = this.ownStage(stageId, context), files = scan(stage.directory), base = this.revision(stage.artifactId, stage.baseRevisionId), changes = {};
    if (entryPath !== undefined) {
      if (this.store.require('workspace_artifact', stage.artifactId).kind !== 'document') fail(400, 'invalid_document_entry', t('serverrun.artifact.entry.websiteIndex'));
      if (entryPath !== null) {
        validateArtifactPath(entryPath);
        entryPath = entryPath.normalize('NFC');
        const proposed = this.documentPresentation({ ...base, files, entryPath });
        if (!proposed.entryPath) fail(400, 'invalid_document_entry', t('serverrun.artifact.entry.previewableRequired'));
        this.authorize(context, 'write', stage.artifactId, entryPath);
      }
    }
    for (const path of new Set([...Object.keys(base.files), ...Object.keys(files)])) if (!same(base.files[path], files[path])) {
      this.authorize(context, 'write', stage.artifactId, path);
      changes[path] = { before: base.files[path]?.sha256 || null, after: files[path] || null };
      if (files[path]) {
        const pathOnDisk = this.object(stage.artifactId, files[path].sha256), bytes = readFileSync(safePath(stage.directory, path));
        if (!existsSync(pathOnDisk)) atomic(pathOnDisk, bytes);
        this.bytes(stage.artifactId, files[path]);
      }
    }
    if (!Object.keys(changes).length && (entryPath === undefined || entryPath === this.documentPresentation(base).entryPath)) fail(409, 'empty_contribution', t('serverrun.artifact.submit.empty'));
    return this.store.put('artifact_contribution', { id: id('con'), artifactId: stage.artifactId, stageId, baseRevisionId: stage.baseRevisionId, changes,
      ...(entryPath === undefined ? {} : { entryPath, entryHash: entryPath === null ? null : files[entryPath].sha256 }),
      ...(context.owner && !context.internalWorkBootstrap ? { ownerDelivery: true } : {}),
      readSet: stage.readSet, mandatoryInputs: stage.mandatoryInputs, contactId: context.contactId, runId: context.runId, state: 'submitted', createdAt: now() });
  }
  candidate(contributionId, context, { resolveDocumentEntry = true } = {}) {
    const contribution = this.store.require('artifact_contribution', contributionId), artifact = this.store.require('workspace_artifact', contribution.artifactId);
    this.authorize(context, 'merge', artifact.id);
    if (contribution.state !== 'submitted') fail(409, 'contribution_quarantined', t('serverrun.artifact.contribution.quarantined'));
    const head = this.revision(artifact.id, artifact.headRevisionId);
    for (const [path, hash] of Object.entries({ ...contribution.mandatoryInputs, ...contribution.readSet })) if ((head.files[path]?.sha256 || null) !== hash) fail(409, 'stale_revision', t('serverrun.artifact.stale.inputs'));
    const files = { ...head.files };
    for (const [path, change] of Object.entries(contribution.changes)) {
      this.authorize(context, 'write', artifact.id, path);
      if ((head.files[path]?.sha256 || null) !== change.before && (head.files[path]?.sha256 || null) !== (change.after?.sha256 || null)) fail(409, 'file_conflict', t('serverrun.artifact.conflict.parallelEdit'));
      if (change.after) { this.bytes(artifact.id, change.after); files[path] = change.after; } else delete files[path];
    }
    const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
    if (Object.keys(sorted).length > 256 || Object.values(sorted).reduce((sum, file) => sum + file.size, 0) > 33_554_432) fail(413, 'artifact_limit', t('serverrun.artifact.limit.integrated'));
    const revisionId = id('rev'), manifest = { id: revisionId, artifactId: artifact.id, parentRevisionId: artifact.headRevisionId, files: sorted, contributionIds: [contributionId] };
    if (artifact.kind === 'document') {
      const setupBriefHash = context.internalWorkBootstrap ? sorted['brief.md']?.sha256 ?? null : head.setupBriefHash === undefined
        ? (sorted['brief.md'] || head.files['brief.md'] ? this.legacySetupBriefHash(artifact.id) : null) : head.setupBriefHash;
      const paths = documentPaths(sorted, setupBriefHash);
      // An inferred entry from a legacy working revision was never promised to readers.
      const inheritedEntry = version => version.entryPath !== undefined || version.deliveredAt || artifact.deliveredRevisionId === version.id
        ? this.documentPresentation(version, setupBriefHash).entryPath : null;
      const previous = inheritedEntry(head);
      const requested = contribution.entryPath;
      if (requested !== undefined) {
        if (requested !== null) {
          this.authorize(context, 'write', artifact.id, requested);
          if (!paths.includes(requested) || sorted[requested].sha256 !== contribution.entryHash) fail(409, 'stale_revision', t('serverrun.artifact.entry.changed'));
        }
        const base = this.revision(artifact.id, contribution.baseRevisionId);
        if (previous !== inheritedEntry(base) && previous !== requested) fail(409, 'stale_revision', t('serverrun.artifact.entry.conflict'));
      }
      manifest.setupBriefHash = setupBriefHash;
      manifest.entryPath = requested !== undefined ? requested : paths.includes(previous) ? previous : resolveDocumentEntry && paths.length === 1 ? paths[0] : null;
    }
    const revision = { ...manifest, manifestHash: digest(JSON.stringify(manifest)), state: 'candidate', createdAt: now() };
    const root = join(this.root(artifact.id), 'revisions'); directory(root); const revisionRoot = join(root, revisionId); directory(revisionRoot);
    atomic(join(revisionRoot, 'manifest.json'), JSON.stringify(manifest)); this.store.put('artifact_revision', revision); return revision;
  }
  validateTree(revision) {
    const root = join(this.root(revision.artifactId), `.validate_${randomUUID()}`); directory(root);
    try {
      for (const [path, file] of Object.entries(revision.files).sort(([a], [b]) => a.localeCompare(b))) {
        const filename = safePath(root, path, true), fd = openSync(filename, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
        try { writeFileSync(fd, this.bytes(revision.artifactId, file)); } finally { closeSync(fd); }
      }
      if (!same(scan(root), revision.files)) fail(409, 'invalid_tree', t('serverrun.artifact.tree.mismatch'));
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
  check(revisionId, context, { final = false } = {}) {
    const initial = this.store.require('artifact_revision', revisionId); this.authorize(context, 'read', initial.artifactId, undefined, revisionId);
    const revision = this.revision(initial.artifactId, revisionId), artifact = this.store.require('workspace_artifact', initial.artifactId), errors = [];
    for (const [path, file] of Object.entries(revision.files)) {
      this.authorize(context, 'read', artifact.id, path, revisionId);
      const text = this.bytes(artifact.id, file).toString('utf8');
      if (!path.endsWith('.html')) continue;
      for (const match of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
        const target = match[1];
        if (target.startsWith('#') || target.startsWith('data:')) continue;
        if (/^(?:[a-z]+:|\/\/|\/)/i.test(target)) { errors.push(t('serverrun.artifact.check.relativeResource', { path })); continue; }
        const relative = posix.normalize(posix.join(posix.dirname(path), target.split(/[?#]/)[0]));
        if (!revision.files[relative]) errors.push(t('serverrun.artifact.check.missingResource', { path, relative }));
      }
    }
    try { this.validateTree(revision); } catch { errors.push(t('serverrun.artifact.tree.conflict')); }
    if (final && artifact.kind === 'website' && !revision.files['index.html']) errors.push(t('serverrun.artifact.check.missingIndex'));
    if (!Object.keys(revision.files).length) errors.push(t('serverrun.artifact.check.empty'));
    const result = { id: `check_${revisionId}`, revisionId, manifestHash: revision.manifestHash, parentRevisionId: revision.parentRevisionId, policyVersion: 2, final, passed: errors.length === 0, errors, checkedAt: now(), scope: 'integrity_and_static_resources' };
    this.store.put('artifact_check', result); return result;
  }
  commit(revisionId, expectedHead, context) {
    const revision = this.store.require('artifact_revision', revisionId); this.authorize(context, 'merge', revision.artifactId);
    const checks = this.store.require('artifact_check', `check_${revisionId}`);
    if (!checks.passed || checks.policyVersion !== 2 || checks.manifestHash !== revision.manifestHash || checks.parentRevisionId !== expectedHead) fail(409, 'checks_failed', t('serverrun.artifact.check.notPassed'));
    this.revision(revision.artifactId, revisionId);
    this.store.transaction(() => {
      const artifact = this.store.require('workspace_artifact', revision.artifactId);
      if (artifact.headRevisionId !== expectedHead || revision.parentRevisionId !== expectedHead) fail(409, 'stale_revision', t('serverrun.artifact.stale.head'));
      artifact.headRevisionId = revisionId; artifact.version++; artifact.updatedAt = now(); artifact.materializationState = 'pending';
      this.store.put('workspace_artifact', artifact); revision.state = 'committed'; this.store.put('artifact_revision', revision);
      for (const contributionId of revision.contributionIds) {
        const contribution = this.store.require('artifact_contribution', contributionId); contribution.state = 'integrated'; contribution.revisionId = revisionId; this.store.put('artifact_contribution', contribution);
      }
    });
    if (context.deferMaterialization) { const artifact = this.store.require('workspace_artifact', revision.artifactId); artifact.materializationState = 'pending_delivery'; this.store.put('workspace_artifact', artifact); this.project(artifact); return artifact; }
    return this.materialize(revision.artifactId);
  }
  integrate(contributionId, context, { resolveDocumentEntry = true, validateCandidate } = {}) {
    const previous = this.store.require('artifact_contribution', contributionId);
    this.authorize(context, 'merge', previous.artifactId);
    if (previous.state === 'integrated') return { artifact: this.store.require('workspace_artifact', previous.artifactId), revision: this.revision(previous.artifactId, previous.revisionId), checks: this.store.require('artifact_check', `check_${previous.revisionId}`) };
    const revision = this.candidate(contributionId, context, { resolveDocumentEntry });
    validateCandidate?.(revision);
    const checks = this.check(revision.id, context);
    const artifact = this.commit(revision.id, revision.parentRevisionId, context);
    return { artifact, revision: this.store.require('artifact_revision', revision.id), checks };
  }
  markDelivered(artifactId, revisionId) {
    const artifact = this.store.require('workspace_artifact', artifactId), revision = this.revision(artifactId, revisionId);
    if (artifact.headRevisionId !== revisionId || artifact.currentRevisionId !== revisionId || artifact.materializationState !== 'clean' || revision.state !== 'committed') fail(409, 'version_conflict', t('serverrun.artifact.delivery.notCurrent'));
    if (artifact.deliveredRevisionId === revisionId) return artifact;
    artifact.deliveredRevisionId = revisionId; artifact.version++; revision.deliveredAt ||= now();
    this.store.put('artifact_revision', revision); this.store.put('workspace_artifact', artifact); this.project(artifact); return artifact;
  }
  materialize(artifactId, options = {}) {
    try { return this.deliverOwnerDocument(this.materializeTree(artifactId, options)); }
    catch (error) { const artifact = this.store.require('workspace_artifact', artifactId); artifact.materializationState = 'unknown'; artifact.materializationError = error.code || 'materialization_failed'; this.store.put('workspace_artifact', artifact); try { this.project(artifact); } catch {} return artifact; }
  }
  deliverOwnerDocument(artifact) {
    if (artifact.kind !== 'document' || artifact.materializationState !== 'clean' || !artifact.currentRevisionId ||
        artifact.currentRevisionId !== artifact.headRevisionId || artifact.currentRevisionId === artifact.deliveredRevisionId) return artifact;
    const revision = this.revision(artifact.id, artifact.currentRevisionId);
    return this.documentPresentation(revision).entryPath &&
      revision.contributionIds.some(id => this.store.get('artifact_contribution', id)?.ownerDelivery)
      ? this.markDelivered(artifact.id, revision.id) : artifact;
  }
  materializeTree(artifactId, { preserve = false } = {}) {
    const artifact = this.store.require('workspace_artifact', artifactId), root = this.root(artifactId), current = join(root, 'current'); directory(current);
    const actual = scan(current, { strict: false }), old = this.revision(artifactId, artifact.currentRevisionId);
    if (!same(actual, old.files) && !preserve) {
      artifact.materializationState = 'blocked_by_local_changes'; this.store.put('workspace_artifact', artifact); this.project(artifact); return artifact;
    }
    const revision = this.revision(artifactId, artifact.headRevisionId), operationId = id('materialize'), next = join(root, `${operationId}_next`); directory(next);
    for (const [path, file] of Object.entries(revision.files)) atomic(safePath(next, path, true), this.bytes(artifactId, file));
    const backupRoot = join(root, 'local-backups'); directory(backupRoot); const backupPath = join(backupRoot, operationId);
    this.store.put('artifact_materialization', { id: operationId, artifactId, revisionId: revision.id, previousRevisionId: artifact.currentRevisionId, backupPath, next, state: 'prepared' });
    const blocked = () => { artifact.materializationState = 'blocked_by_local_changes'; this.store.put('workspace_artifact', artifact); this.store.put('artifact_materialization', { id: operationId, artifactId, revisionId: revision.id, backupPath, next, state: 'blocked' }); this.project(artifact); return artifact; };
    if (!same(scan(current, { strict: false }), actual)) return blocked();
    renameSync(current, backupPath);
    if (!same(scan(backupPath, { strict: false }), actual)) { renameSync(backupPath, current); return blocked(); }
    renameSync(next, current);
    // Keep the old tree even when initially clean: open file handles may modify it.
    artifact.currentRevisionId = revision.id; artifact.materializationState = 'clean';
    this.store.put('workspace_artifact', artifact); this.store.put('artifact_materialization', { id: operationId, artifactId, revisionId: revision.id, backupPath, state: 'completed' });
    this.project(artifact); return { ...artifact, ...(preserve ? { backupPath } : {}) };
  }
  inspectLocal(artifactId) {
    const artifact = this.store.require('workspace_artifact', artifactId);
    try {
      if (!same(scan(join(this.root(artifactId), 'current'), { strict: false }), this.revision(artifactId, artifact.currentRevisionId).files)) {
        artifact.materializationState = 'blocked_by_local_changes'; this.store.put('workspace_artifact', artifact);
      } else if (artifact.headRevisionId === artifact.currentRevisionId && artifact.materializationState === 'blocked_by_local_changes') {
        artifact.materializationState = 'clean'; this.store.put('workspace_artifact', artifact);
      }
    } catch { artifact.materializationState = 'blocked_by_local_changes'; this.store.put('workspace_artifact', artifact); }
    return artifact;
  }
  resolveLocal(artifactId, action, context) {
    this.authorize(context, 'merge', artifactId);
    if (action !== 'preserve-and-update') fail(400, 'invalid_action', t('serverrun.artifact.local.preserveRequired'));
    return this.materialize(artifactId, { preserve: true });
  }
  ownerChange(artifactId, input, context) {
    if (!context.owner) fail(403, 'permission_required', t('serverrun.artifact.owner.required'));
    const artifact = this.store.require('workspace_artifact', artifactId);
    if (artifact.version !== input.expectedVersion) fail(409, 'version_conflict', t('serverrun.artifact.version.conflict'));
    if (['accept', 'archive', 'unarchive'].includes(input.action)) {
      if (input.action === 'accept') { const revision = this.revision(artifactId, input.revisionId); if (revision.state !== 'committed') fail(409, 'invalid_revision', t('serverrun.artifact.accept.integratedOnly')); artifact.acceptedRevisionId = revision.id; }
      else artifact.status = input.action === 'archive' ? 'archived' : 'active';
      artifact.version++; artifact.updatedAt = now(); artifact.lastOwnerOperation = { id: context.runId, action: input.action, revisionId: input.revisionId, expectedVersion: input.expectedVersion }; this.store.put('workspace_artifact', artifact); this.project(artifact); return artifact;
    }
    if (!['edit', 'restore', 'import-local', 'set-entry'].includes(input.action)) fail(400, 'invalid_action', t('serverrun.artifact.action.invalid'));
    const baseId = input.action === 'import-local' ? artifact.currentRevisionId : artifact.headRevisionId;
    const stage = this.stage(artifactId, context.runId, baseId, context), base = this.revision(artifactId, baseId);
    let entryPath;
    if (input.action === 'edit') this.write(stage.id, { path: input.path, text: input.text, expectedHash: input.expectedHash }, context);
    else if (input.action === 'set-entry') {
      validateArtifactPath(input.path);
      entryPath = input.path;
    } else {
      const local = input.action === 'import-local';
      const restored = local ? null : this.revision(artifactId, input.revisionId);
      const target = local ? scan(join(this.root(artifactId), 'current')) : restored.files;
      if (restored && artifact.kind === 'document') entryPath = this.documentPresentation(restored).entryPath;
      for (const path of new Set([...Object.keys(base.files), ...Object.keys(target)])) {
        if (base.files[path]?.sha256 === target[path]?.sha256) continue;
        const text = target[path] ? local ? readFileSync(safePath(join(this.root(artifactId), 'current'), path), 'utf8') : this.bytes(artifactId, target[path]).toString('utf8') : null;
        if (text !== null && digest(text) !== target[path].sha256) fail(409, 'local_changes', t('serverrun.artifact.local.changedDuringRead'));
        this.write(stage.id, { path, text, expectedHash: base.files[path]?.sha256 || null }, context);
      }
    }
    const contribution = this.submit(stage.id, context, { entryPath });
    contribution.summary = ({ 'import-local': '导入人的本地修改', restore: `恢复版本 ${input.revisionId}`, 'set-entry': '设置正文入口', edit: '人编辑文件' })[input.action];
    this.store.put('artifact_contribution', contribution);
    const result = this.integrate(contribution.id, context);
    return input.action === 'import-local' ? this.materialize(artifactId, { preserve: true }) : result.artifact;
  }
  recover() {
    for (const operation of this.store.list('artifact_materialization').filter(item => item.state === 'prepared')) {
      try {
        if (!validId(operation.id)) fail(500, 'artifact_corrupted', t('serverrun.artifact.materialization.invalid'));
        const root = this.root(operation.artifactId), current = join(root, 'current'), next = join(root, `${operation.id}_next`), backupRoot = join(root, 'local-backups'); directory(backupRoot);
        const backup = join(backupRoot, operation.id), artifact = this.store.require('workspace_artifact', operation.artifactId);
        if (artifact.headRevisionId !== operation.revisionId) { this.store.put('artifact_materialization', { ...operation, state: 'superseded' }); continue; }
        const revision = this.revision(artifact.id, operation.revisionId);
        if (!existsSync(current) && existsSync(next)) renameSync(next, current);
        else if (!existsSync(current) && existsSync(backup)) renameSync(backup, current);
        if (existsSync(current) && same(scan(current), revision.files)) {
          artifact.currentRevisionId = revision.id; artifact.materializationState = 'clean';
          this.store.put('workspace_artifact', artifact); this.store.put('artifact_materialization', { ...operation, state: 'completed' }); this.project(artifact);
          this.deliverOwnerDocument(artifact);
        }
      } catch {
        const artifact = this.store.get('workspace_artifact', operation.artifactId);
        if (artifact) this.store.put('workspace_artifact', { ...artifact, materializationState: 'unknown' });
      }
    }
    for (const artifact of this.store.list('workspace_artifact')) {
      try {
        if (artifact.materializationState === 'pending') this.materialize(artifact.id);
        else if (artifact.kind === 'document' && artifact.materializationState === 'clean' && artifact.headRevisionId !== artifact.deliveredRevisionId) {
          this.deliverOwnerDocument(this.inspectLocal(artifact.id));
        }
      }
      catch { this.store.put('workspace_artifact', { ...artifact, materializationState: 'unknown' }); }
    }
  }
}
