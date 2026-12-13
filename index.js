/**
 * Host half of `dsh-session-tool`.
 *
 * Owns authenticated exact Fetch routes under `/api/session-tool`:
 *
 * - `GET  /api/session-tool/defaults` suggests a target folder and file name
 *   for one Session, and reports whether that Session is archived.
 * - `POST /api/session-tool/export` writes the requested Session's Markdown
 *   transcript to the folder and file name the caller chose.
 * - `POST /api/session-tool/delete` moves one archived Session's stored folder
 *   to the platform trash, then releases its archive and workspace records.
 *
 * The browser half discovers these routes; no Model-visible tool is added.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { link, open, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

/** Connection owns the authenticated `/api` channel these routes live on. */
export const inject = ['connection']

/** Shared prefix of this plugin's exact routes. */
const ROUTE_PREFIX = '/api/session-tool'

/** Longest accepted file name stem, in characters, before `.md` is appended. */
const MAX_FILENAME_LENGTH = 112

/** Largest transcript this route accepts, in bytes. */
const MAX_MARKDOWN_BYTES = 64 * 1024 * 1024

/** Bound one trash operation so a stuck shell cannot hold the request open. */
const TRASH_TIMEOUT_MS = 300_000

/** Marker the Windows helper prints when the Recycle Bin entry was verified. */
const RECYCLED_MARKER = 'DSH_SESSION_TOOL_RECYCLED='

/** Marker the Windows helper prints when it refused or failed. */
const ERROR_MARKER = 'DSH_SESSION_TOOL_ERROR='

/**
 * Register the three routes on Connection's exact Fetch registry.
 * @param ctx - Host context carrying `connection`.
 */
export function apply(ctx) {
  const connection = ctx.get('connection') ?? ctx.connection
  if (connection === undefined || connection === null || typeof connection.fetch?.register !== 'function') return
  const register = (route) => {
    ctx.effect(() => connection.fetch.register(route), `dsh-session-tool: ${route.path}`)
  }
  register({
    path: `${ROUTE_PREFIX}/defaults`,
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: (request) => respondToHead(request, () => handleDefaults(ctx, request)),
  })
  register({
    path: `${ROUTE_PREFIX}/export`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: (request) => handleExport(ctx, request),
  })
  register({
    path: `${ROUTE_PREFIX}/delete`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: (request) => handleDelete(ctx, request),
  })
}

/**
 * Answer `HEAD` with the same status and headers a `GET` would produce, without
 * leaving a response body open.
 * @param request - the incoming request.
 * @param run - produces the `GET` response.
 * @returns the response to send.
 */
async function respondToHead(request, run) {
  const response = await run()
  if (request.method !== 'HEAD') return response
  await response.body?.cancel()
  return new Response(null, { status: response.status, headers: response.headers })
}

/**
 * Suggest the folder and file name for exporting one Session.
 * @param ctx - Host context carrying session persistence and the workspace registry.
 * @param request - `GET` request with `sessionId` and an optional `title`.
 * @returns JSON with `directory`, `filename`, and `archived`.
 */
async function handleDefaults(ctx, request) {
  const url = new URL(request.url)
  const sessionId = text(url.searchParams.get('sessionId'))
  if (sessionId === '') return failure(400, 'missing-session', 'A session id is required.')
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined || persistence === null) {
    return failure(500, 'unavailable', 'Session storage is unavailable in this Harness.')
  }
  let snapshot
  try {
    snapshot = await persistence.stat(sessionId)
  } catch (error) {
    return failure(500, 'stat-failed', shortMessage(error))
  }
  if (snapshot === undefined || snapshot === null) {
    return failure(404, 'not-found', 'That session is no longer stored.')
  }
  const recorded = text(snapshot.header?.cwd)
  const directory = isDirectory(recorded) ? recorded : fallbackDirectory(ctx)
  const filename = suggestFilename(url.searchParams.get('title'), sessionId)
  return json({ ok: true, sessionId, directory, filename, archived: isArchived(ctx, sessionId) })
}

/**
 * Write one Markdown transcript to the caller's chosen folder and file name.
 *
 * The Session must still be stored, the file name must be a single `.md`
 * segment, and an existing file is replaced only when the caller sets
 * `overwrite`. The file is published atomically from a sibling temporary file.
 * @param ctx - Host context carrying session persistence.
 * @param request - `POST` request with sessionId, directory, filename, markdown, overwrite.
 * @returns JSON with the written absolute path and byte length.
 */
async function handleExport(ctx, request) {
  let body
  try {
    body = await request.json()
  } catch {
    return failure(400, 'bad-json', 'The export request body was not valid JSON.')
  }
  if (body === null || typeof body !== 'object') {
    return failure(400, 'bad-json', 'The export request body was not valid JSON.')
  }
  const sessionId = text(body.sessionId)
  if (sessionId === '') return failure(400, 'missing-session', 'A session id is required.')
  const markdown = typeof body.markdown === 'string' ? body.markdown : ''
  if (markdown === '') return failure(400, 'empty-session', 'This session has no transcript to export.')
  if (Buffer.byteLength(markdown, 'utf8') > MAX_MARKDOWN_BYTES) {
    return failure(413, 'too-large', 'This transcript is too large to export through the browser.')
  }
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined || persistence === null) {
    return failure(500, 'unavailable', 'Session storage is unavailable in this Harness.')
  }
  let snapshot
  try {
    snapshot = await persistence.stat(sessionId)
  } catch (error) {
    return failure(500, 'stat-failed', shortMessage(error))
  }
  if (snapshot === undefined || snapshot === null) {
    return failure(404, 'not-found', 'That session is no longer stored.')
  }
  const directory = text(body.directory)
  if (directory === '' || !isAbsolute(directory)) {
    return failure(400, 'bad-directory', 'Enter an absolute folder path.')
  }
  let folder
  try {
    folder = statSync(directory)
  } catch {
    return failure(400, 'directory-missing', 'That folder does not exist.')
  }
  if (!folder.isDirectory()) return failure(400, 'not-a-directory', 'That path is not a folder.')
  const filename = suggestFilename(body.filename, sessionId)
  if (filename === '' || !/\.md$/iu.test(filename)) {
    return failure(400, 'bad-filename', 'Enter a file name ending in .md.')
  }
  const target = join(directory, filename)
  const overwrite = body.overwrite === true
  const temporary = join(directory, `.${filename}.${process.pid}-${randomUUID()}.tmp`)
  let handle
  try {
    handle = await open(temporary, 'wx')
    await handle.writeFile(markdown, 'utf8')
    await handle.sync()
  } catch (error) {
    await handle?.close().catch(() => {})
    await unlink(temporary).catch(() => {})
    return failure(500, 'write-failed', shortMessage(error))
  }
  await handle.close().catch(() => {})
  try {
    if (overwrite) {
      await rename(temporary, target)
    } else {
      await publishExclusive(temporary, target)
    }
  } catch (error) {
    await unlink(temporary).catch(() => {})
    if (isAlreadyExists(error)) {
      return failure(409, 'exists', 'A file with that name already exists.')
    }
    return failure(500, 'write-failed', shortMessage(error))
  }
  return json({ ok: true, path: target, bytes: Buffer.byteLength(markdown, 'utf8') })
}

/**
 * Publish a temporary file without replacing an existing target.
 *
 * A hard link is created beside the completed temporary file, so the check and
 * the publish are one filesystem operation. Filesystems that refuse hard links
 * fall back to a checked rename.
 * @param temporary - the completed sibling file.
 * @param target - the destination path.
 */
async function publishExclusive(temporary, target) {
  try {
    await link(temporary, target)
    await unlink(temporary)
    return
  } catch (error) {
    if (isAlreadyExists(error)) throw error
  }
  if (existsSync(target)) {
    const error = new Error('target exists')
    error.code = 'EEXIST'
    throw error
  }
  await rename(temporary, target)
}

/**
 * Move one archived Session's stored folder to the platform trash.
 *
 * Refuses unless the workspace registry still lists the Session as archived and
 * neither a live Session nor a live Agent holds it. The archive and workspace
 * records are released only after the folder is verified gone, so a failed or
 * unverified trash operation changes nothing and can be retried.
 * @param ctx - Host context carrying the workspace registry and session storage.
 * @param request - `POST` request with sessionId.
 * @returns JSON with the recycled folder path, the trash mechanism, and warnings.
 */
async function handleDelete(ctx, request) {
  let body
  try {
    body = await request.json()
  } catch {
    return failure(400, 'bad-json', 'The delete request body was not valid JSON.')
  }
  if (body === null || typeof body !== 'object') {
    return failure(400, 'bad-json', 'The delete request body was not valid JSON.')
  }
  const sessionId = text(body.sessionId)
  if (sessionId === '') return failure(400, 'missing-session', 'A session id is required.')
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined || registry === null) {
    return failure(500, 'unavailable', 'The workspace registry is unavailable in this Harness.')
  }
  if (!isArchived(ctx, sessionId)) {
    return failure(409, 'not-archived', 'Only archived sessions can be deleted. Archive it first.')
  }
  const live = liveState(ctx, sessionId)
  if (live === 'unavailable') {
    return failure(500, 'unavailable', 'The live-session registry is unavailable in this Harness.')
  }
  if (live === 'active') {
    return failure(409, 'session-active', 'Stop this session before deleting it.')
  }
  const persistence = ctx.get('sessionPersistence')
  if (persistence === undefined || persistence === null) {
    return failure(500, 'unavailable', 'Session storage is unavailable in this Harness.')
  }
  let snapshot
  try {
    snapshot = await persistence.stat(sessionId)
  } catch (error) {
    return failure(500, 'stat-failed', shortMessage(error))
  }
  if (snapshot === undefined || snapshot === null) {
    const warnings = await releaseRecords(registry, sessionId)
    return json({ ok: true, sessionId, folder: '', trash: 'none', gone: true, warnings })
  }
  const artifact = text(snapshot.location?.path)
  const folder = artifact === '' ? '' : dirname(artifact)
  if (folder === '') {
    const warnings = await releaseRecords(registry, sessionId)
    warnings.push('This Harness keeps no per-session folder for that session, so only its records were released.')
    return json({ ok: true, sessionId, folder: '', trash: 'none', gone: false, warnings })
  }
  if (basename(folder) !== sessionId) {
    return failure(409, 'unsafe-location', 'Refused: the stored location is not a per-session folder.')
  }
  if (!existsSync(folder)) {
    const warnings = await releaseRecords(registry, sessionId)
    warnings.push('The session folder was already missing, so only its records were released.')
    return json({ ok: true, sessionId, folder, trash: 'gone', gone: true, warnings })
  }
  let outcome
  try {
    outcome = await moveToTrash(folder)
  } catch (error) {
    if (!existsSync(folder)) {
      return failure(
        500,
        'trash-unknown',
        'The Recycle Bin request failed after the folder disappeared. Nothing was released; retry the delete to clean up.',
      )
    }
    return failure(500, 'trash-failed', shortMessage(error))
  }
  if (existsSync(folder)) {
    return failure(
      500,
      'trash-unknown',
      'The Recycle Bin request finished but the folder is still there. Nothing was released; check the folder and try again.',
    )
  }
  const warnings = await releaseRecords(registry, sessionId)
  if (outcome.verified === false) {
    warnings.push('The folder is gone but no Recycle Bin entry was found; it may not be restorable.')
  }
  return json({ ok: true, sessionId, folder, trash: outcome.method, verified: outcome.verified !== false, warnings })
}

/**
 * Classify whether a live Session or a live Agent still holds one Session id.
 * @param ctx - Host context carrying the Session and Agent registries.
 * @param sessionId - the Session to test.
 * @returns `unavailable` when the registry cannot answer, `active` when held,
 *   otherwise `idle`.
 */
function liveState(ctx, sessionId) {
  const sessions = ctx.get('sessions')
  if (typeof sessions?.get !== 'function') return 'unavailable'
  if (sessions.get(sessionId) !== undefined) return 'active'
  const agents = ctx.get('agents')
  if (typeof agents?.get === 'function' && agents.get(sessionId) !== undefined) return 'active'
  return 'idle'
}

/**
 * Drop the archive flag and every workspace account for a deleted Session.
 * Both writes are idempotent; a failure is reported as a warning because the
 * folder is already gone.
 * @param registry - the workspace registry service.
 * @param sessionId - the deleted Session.
 * @returns warning messages for writes that failed.
 */
async function releaseRecords(registry, sessionId) {
  const warnings = []
  let workspaces = []
  try {
    workspaces = registry.list()
  } catch (error) {
    warnings.push(`Could not read workspaces: ${shortMessage(error)}`)
  }
  for (const workspace of workspaces) {
    if (typeof workspace?.detachSession !== 'function') continue
    try {
      await workspace.detachSession(sessionId)
    } catch (error) {
      warnings.push(`Could not release the workspace record: ${shortMessage(error)}`)
    }
  }
  try {
    await registry.unarchiveSession(sessionId)
  } catch (error) {
    warnings.push(`Could not clear the archive flag: ${shortMessage(error)}`)
  }
  return warnings
}

/**
 * Whether the workspace registry currently hides one Session as archived.
 * @param ctx - Host context carrying the workspace registry.
 * @param sessionId - the Session to test.
 * @returns whether that Session is archived.
 */
function isArchived(ctx, sessionId) {
  const registry = ctx.get('workspaceRegistry')
  if (registry === undefined || registry === null) return false
  let ids
  try {
    ids = registry.archivedSessionIds
  } catch {
    return false
  }
  return Array.isArray(ids) && ids.includes(sessionId)
}

/**
 * Suggest an absolute export folder when the Session recorded none.
 * @param ctx - Host context carrying the workspace registry.
 * @returns an existing folder, preferring a workspace directory.
 */
function fallbackDirectory(ctx) {
  let workspaces = []
  try {
    workspaces = ctx.get('workspaceRegistry')?.list?.() ?? []
  } catch {
    workspaces = []
  }
  for (const workspace of workspaces) {
    if (isDirectory(text(workspace?.path))) return workspace.path
  }
  const home = text(process.env.DSH_HOME)
  if (isDirectory(home)) return home
  return homedir()
}

/**
 * Build one `.md` file name from a title, falling back to the Session id.
 * @param value - the proposed title or file name.
 * @param sessionId - the Session id used as a fallback base name.
 * @returns a sanitized file name ending in `.md`.
 */
export function suggestFilename(value, sessionId) {
  const raw = text(value)
  const cleaned = sanitizeFilename(raw) || sanitizeFilename(sessionId) || 'session'
  const withoutExtension = /\.md$/iu.test(cleaned) ? cleaned.slice(0, -3) : cleaned
  const stem = Array.from(withoutExtension).slice(0, MAX_FILENAME_LENGTH).join('').trim()
  return `${avoidDeviceName(stem || 'session')}.md`
}

/**
 * Remove characters a file name cannot carry on Windows and trim the result.
 * Length capping happens in {@link suggestFilename}, after the extension is
 * separated, so the reported name and the written name always agree.
 * @param value - the raw name.
 * @returns a single path segment, or an empty string.
 */
export function sanitizeFilename(value) {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\u0000-\u001f<>:"/\\|?*]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^[.\s]+/u, '')
    .replace(/[.\s]+$/u, '')
    .slice(0, 400)
    .trim()
}

/**
 * Keep a Windows device name from becoming the file stem.
 * @param stem - the sanitized stem.
 * @returns a stem that is not a reserved device name.
 */
function avoidDeviceName(stem) {
  if (!/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)$/iu.test(stem)) return stem
  return `${stem}_`
}

/**
 * Whether one path is an existing directory.
 * @param path - a possibly empty path.
 * @returns whether it names an existing directory.
 */
function isDirectory(path) {
  if (path === '' || !isAbsolute(path)) return false
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Move one folder to the platform trash.
 * @param folder - absolute path of an existing directory.
 * @returns which mechanism ran and whether the item is verifiably restorable.
 */
export async function moveToTrash(folder) {
  if (process.platform === 'win32') {
    const output = await recycleOnWindows(folder)
    return { method: 'recycle-bin', verified: output.includes(`${RECYCLED_MARKER}1`) }
  }
  if (process.platform === 'darwin') {
    const stamp = `${Date.now()}-${process.pid}`
    await rename(folder, join(homedir(), '.Trash', `${basename(folder)}-${stamp}`))
    return { method: 'trash-folder', verified: true }
  }
  await runCommand('gio', ['trash', '--', folder])
  return { method: 'gio', verified: true }
}

/**
 * Send one folder to the Windows Recycle Bin through the shell's own API, then
 * report whether the Recycle Bin holds an entry for it.
 *
 * The helper refuses to run without an interactive desktop, because the shell
 * API silently falls back to permanent deletion in that case.
 * @param folder - absolute path of an existing directory.
 * @returns the helper's standard output.
 */
async function recycleOnWindows(folder) {
  const escaped = folder.replace(/'/gu, "''")
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    'try {',
    "  $ErrorActionPreference = 'Stop'",
    '  Add-Type -AssemblyName Microsoft.VisualBasic',
    `  $target = '${escaped}'`,
    "  if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw 'The session folder does not exist.' }",
    "  if (-not [Environment]::UserInteractive) { throw 'The Recycle Bin needs an interactive desktop session; refusing to delete permanently.' }",
    "  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($target, 'OnlyErrorDialogs', 'SendToRecycleBin')",
    "  if (Test-Path -LiteralPath $target) { throw 'The session folder still exists after the Recycle Bin request.' }",
    '  $parent = [System.IO.Path]::GetDirectoryName($target)',
    '  $leaf = [System.IO.Path]::GetFileName($target)',
    '  $found = $false',
    '  try {',
    '    $shell = New-Object -ComObject Shell.Application',
    '    foreach ($item in $shell.Namespace(10).Items()) {',
    '      if ($item.Name -ine $leaf) { continue }',
    '      $from = $null',
    "      try { $from = $item.ExtendedProperty('System.Recycle.DeletedFrom') } catch { $from = $null }",
    "      if ($null -eq $from -or $from -eq '' -or $from -ieq $parent) { $found = $true; break }",
    '    }',
    '  } catch { $found = $false }',
    `  if ($found) { '${RECYCLED_MARKER}1' } else { '${RECYCLED_MARKER}0' }`,
    `} catch { '${ERROR_MARKER}' + $_.Exception.Message; exit 1 }`,
  ].join('; ')
  const encoded = Buffer.from(script, 'utf16le').toString('base64')
  return runPowerShell(['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded])
}

/**
 * Run one PowerShell helper, retrying with `pwsh.exe` when `powershell.exe` is
 * missing, and turn the helper's own error marker into a clean message.
 * @param args - PowerShell arguments.
 * @returns the helper's standard output.
 */
async function runPowerShell(args) {
  try {
    return await runCommand('powershell.exe', args)
  } catch (error) {
    const fromStderr = markerMessage(error.stderr)
    const fromStdout = markerMessage(error.stdout)
    if (fromStderr !== undefined) throw new Error(fromStderr)
    if (fromStdout !== undefined) throw new Error(fromStdout)
    if (!isMissingCommand(error)) throw error
    return await runCommand('pwsh.exe', args)
  }
}

/**
 * Extract the helper's error text from captured output.
 * @param output - captured standard output or error.
 * @returns the clean message, or undefined when the marker is absent.
 */
function markerMessage(output) {
  const raw = String(output ?? '')
  const at = raw.indexOf(ERROR_MARKER)
  if (at < 0) return undefined
  const line = raw.slice(at + ERROR_MARKER.length).split(/\r?\n/u)[0].trim()
  return line === '' ? 'The Recycle Bin operation failed.' : line
}

/**
 * Run one bounded child process and reject with its stderr when it fails.
 * @param command - executable name or path.
 * @param args - argument list.
 * @returns the captured standard output.
 */
function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { windowsHide: true, timeout: TRASH_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          const detail = text(stderr) || text(stdout) || error.message
          const failure = new Error(detail)
          failure.code = error.code
          failure.stderr = String(stderr ?? '')
          failure.stdout = String(stdout ?? '')
          reject(failure)
          return
        }
        resolve(String(stdout ?? ''))
      },
    )
  })
}

/**
 * Whether a child-process error says the executable itself was missing.
 * @param error - a rejection from {@link runCommand}.
 * @returns whether another PowerShell executable may be tried.
 */
function isMissingCommand(error) {
  return error?.code === 'ENOENT' || /\bENOENT\b/u.test(String(error?.message ?? ''))
}

/**
 * Whether a filesystem error says the target already exists.
 * @param error - a rejected filesystem call.
 * @returns whether the code is `EEXIST`.
 */
function isAlreadyExists(error) {
  return error?.code === 'EEXIST'
}

/**
 * Build a JSON response.
 * @param body - JSON-serializable value.
 * @param status - HTTP status, 200 by default.
 * @returns the response to send.
 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * Build one JSON failure body with its HTTP status.
 * @param status - HTTP status.
 * @param code - stable machine code the browser maps to localized text.
 * @param message - human-readable detail.
 * @returns the response to send.
 */
function failure(status, code, message) {
  return json({ ok: false, code, message }, status)
}

/**
 * Read one trimmed string from untrusted input.
 * @param value - any value.
 * @returns the trimmed string, or an empty string.
 */
function text(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Read a short message from an arbitrary rejection.
 * @param error - any thrown value.
 * @returns a non-empty message, at most 300 characters.
 */
function shortMessage(error) {
  const message = error instanceof Error ? error.message : String(error)
  return message.length > 300 ? `${message.slice(0, 300)}…` : message
}