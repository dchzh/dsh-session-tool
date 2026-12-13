/**
 * Browser half of `dsh-session-tool`.
 *
 * Contributes two rows to the workspace Session "..." menu through the shared
 * context-menu service, and owns the confirmation/export dialog rendered in the
 * frame-wide overlay. All file work happens on the Host; this module only
 * collects the destination, asks the Host for the Markdown transcript, and
 * reports the result.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-tool',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef } = React

    const NS = 'session-tool'
    const DEFAULTS_ROUTE = 'api/session-tool/defaults'
    const EXPORT_ROUTE = 'api/session-tool/export'
    const DELETE_ROUTE = 'api/session-tool/delete'
    const MARKDOWN_ROUTE = 'api/session.markdown'
    const DEFAULTS_TIMEOUT_MS = 20_000
    const EXPORT_TIMEOUT_MS = 60_000
    const DELETE_TIMEOUT_MS = 320_000

    const en = {
      'menu.export': 'Export session as Markdown',
      'menu.delete': 'Delete archived session…',
      'dialog.exportTitle': 'Export session',
      'dialog.exportDesc': 'Save the complete conversation transcript of “{title}” as one Markdown file.',
      'dialog.deleteTitle': 'Delete archived session',
      'dialog.deleteDesc': 'The whole stored folder of “{title}” moves to the Recycle Bin, where you can restore it. Other sessions are not touched.',
      'field.directory': 'Folder',
      'field.filename': 'File name',
      'field.directoryPlaceholder': 'Full path, for example D:\\Backups',
      'field.filenamePlaceholder': 'For example session-notes.md',
      'field.preview': 'Saved as {name}',
      'action.browse': 'Browse…',
      'action.cancel': 'Cancel',
      'action.export': 'Export',
      'action.overwrite': 'Overwrite and export',
      'action.delete': 'Move to Recycle Bin',
      'action.close': 'Close',
      'action.closeDialog': 'Close dialog',
      'status.loading': 'Reading the session…',
      'status.exporting': 'Writing the Markdown file…',
      'status.deleting': 'Moving the session folder to the Recycle Bin…',
      'status.exported': 'Exported:',
      'status.deleted': 'Moved to the Recycle Bin.',
      'status.deletedFrom': 'Source folder:',
      'status.deletedRecords': 'The archived session’s records were released; no stored folder was left to move.',
      'status.warning': 'Note:',
      'error.empty-directory': 'Enter the full path of the folder to save into.',
      'error.empty-filename': 'Enter a valid file name.',
      'error.exists': 'A file with that name already exists. Overwrite it, or choose another name.',
      'error.markdown-unavailable': 'Could not read this session: either the session is gone or this Harness has no Markdown reader.',
      'error.markdown-failed': 'Could not read this session for export. Try again.',
      'error.defaults-failed': 'Could not read the suggested folder. Type a folder path instead.',
      'error.network': 'The Harness did not answer. Check the connection and try again.',
      'error.timeout': 'The Harness took too long to answer. Try again.',
      'error.browse-unavailable': 'No folder picker is available here. Type the path instead.',
      'error.browse-failed': 'Could not open the folder picker. Type the path instead.',
      'error.unknown': 'The operation failed.',
      'error.bad-directory': 'Enter an absolute folder path.',
      'error.directory-missing': 'That folder does not exist.',
      'error.not-a-directory': 'That path is not a folder.',
      'error.bad-filename': 'Enter a valid file name.',
      'error.empty-session': 'This session has no transcript to export.',
      'error.too-large': 'This session is too large to export through the browser.',
      'error.write-failed': 'Could not write the file. Check that the folder allows writes.',
      'error.not-found': 'That session is no longer stored.',
      'error.not-archived': 'Only archived sessions can be deleted. Archive it first.',
      'error.session-active': 'This session still has running work. Stop it before deleting.',
      'error.unsafe-location': 'Refused: the stored location is not a per-session folder.',
      'error.trash-failed': 'The Recycle Bin could not take this folder. Nothing was deleted.',
      'error.trash-unknown': 'The Recycle Bin operation did not finish cleanly. Nothing was released; retry the delete.',
      'error.unavailable': 'A required Harness service is unavailable.',
      'error.stat-failed': 'Could not read this session’s storage record.',
      'error.bad-json': 'The Harness rejected the request format.',
      'error.missing-session': 'No session was identified for this action.',
    }

    const zh = {
      'menu.export': '导出会话为 Markdown',
      'menu.delete': '删除归档会话…',
      'dialog.exportTitle': '导出会话',
      'dialog.exportDesc': '把“{title}”的完整对话记录保存为一个 Markdown 文件。',
      'dialog.deleteTitle': '删除归档会话',
      'dialog.deleteDesc': '“{title}”的整个会话存储文件夹将被移到回收站，可随时从回收站还原；不会影响其他会话。',
      'field.directory': '保存位置',
      'field.filename': '文件名',
      'field.directoryPlaceholder': '完整路径，例如 D:\\备份',
      'field.filenamePlaceholder': '例如 会话记录.md',
      'field.preview': '将保存为 {name}',
      'action.browse': '浏览…',
      'action.cancel': '取消',
      'action.export': '导出',
      'action.overwrite': '覆盖并导出',
      'action.delete': '移到回收站',
      'action.close': '关闭',
      'action.closeDialog': '关闭对话框',
      'status.loading': '正在读取会话…',
      'status.exporting': '正在写入 Markdown 文件…',
      'status.deleting': '正在把会话文件夹移到回收站…',
      'status.exported': '已导出到：',
      'status.deleted': '已移到回收站。',
      'status.deletedFrom': '原文件夹：',
      'status.deletedRecords': '已清理该归档会话的记录，没有可移动的存储文件夹。',
      'status.warning': '注意：',
      'error.empty-directory': '请填写要保存到的文件夹完整路径。',
      'error.empty-filename': '请填写有效的文件名。',
      'error.exists': '该位置已有同名文件。可以覆盖，或换一个文件名。',
      'error.markdown-unavailable': '无法读取该会话：会话可能已被删除，或当前 Harness 没有提供 Markdown 读取接口。',
      'error.markdown-failed': '读取该会话失败，请重试。',
      'error.defaults-failed': '无法读取建议位置，请手动填写文件夹路径。',
      'error.network': 'Harness 没有响应，请检查连接后重试。',
      'error.timeout': 'Harness 响应超时，请重试。',
      'error.browse-unavailable': '此处没有可用的文件夹选择器，请直接填写路径。',
      'error.browse-failed': '无法打开文件夹选择器，请直接填写路径。',
      'error.unknown': '操作失败。',
      'error.bad-directory': '请填写绝对路径的文件夹。',
      'error.directory-missing': '该文件夹不存在。',
      'error.not-a-directory': '该路径不是文件夹。',
      'error.bad-filename': '请填写有效的文件名。',
      'error.empty-session': '该会话没有可导出的记录。',
      'error.too-large': '该会话太大，无法通过浏览器导出。',
      'error.write-failed': '写入文件失败，请确认该文件夹可写。',
      'error.not-found': '该会话已不在存储中。',
      'error.not-archived': '只有已归档的会话才能删除，请先归档。',
      'error.session-active': '该会话仍有正在运行的工作，请先停止再删除。',
      'error.unsafe-location': '已拒绝：存储位置不是单个会话的文件夹。',
      'error.trash-failed': '回收站无法接收该文件夹，未做任何删除。',
      'error.trash-unknown': '回收站操作没有正常完成，未释放任何记录，请重试删除。',
      'error.unavailable': '当前 Harness 缺少所需服务。',
      'error.stat-failed': '读取该会话的存储记录失败。',
      'error.bad-json': 'Harness 拒绝了请求格式。',
      'error.missing-session': '这个操作没有拿到会话标识。',
    }

    /** The empty dialog state. */
    const CLOSED = Object.freeze({
      open: false,
      kind: null,
      sessionId: '',
      displayTitle: '',
      phase: 'idle',
      directory: '',
      filename: '',
      error: '',
      errorCode: null,
      resultPath: '',
      warning: '',
    })

    /**
     * Minimal snapshot store: `getSnapshot`/`subscribe` are what a Slot's
     * `hooks` face consumes.
     * @param initial - starting state.
     * @returns the store handle.
     */
    function createStore(initial) {
      let state = initial
      const listeners = new Set()
      return {
        getSnapshot: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        set(next) {
          state = next
          for (const listener of listeners) listener()
        },
        update(project) {
          const next = project(state)
          if (next !== undefined) this.set(next)
        },
      }
    }

    /**
     * Read one JSON response or throw an error carrying its machine code.
     * @param response - the Fetch response.
     * @returns the parsed JSON body.
     */
    async function readJson(response) {
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (response.ok && body !== null && body.ok !== false) return body
      const error = new Error((body && body.message) || `HTTP ${response.status}`)
      error.code = (body && body.code) || (response.status === 404 ? 'not-found' : `http-${response.status}`)
      error.status = response.status
      throw error
    }

    /**
     * Run one Fetch call with a timeout and an optional abort signal.
     * @param route - document-relative route.
     * @param init - Fetch options.
     * @param timeoutMs - abort horizon.
     * @param controller - caller-owned controller so closing the dialog can cancel.
     * @returns the raw response.
     */
    async function fetchWithTimeout(route, init, timeoutMs, controller) {
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        return await fetch(route, { ...init, signal: controller.signal })
      } catch {
        const error = new Error('network')
        error.code = controller.signal.aborted ? 'timeout' : 'network'
        throw error
      } finally {
        clearTimeout(timer)
      }
    }

    /**
     * Read one JSON document.
     * @param route - document-relative route.
     * @param timeoutMs - abort horizon.
     * @param controller - caller-owned controller.
     * @returns the parsed JSON result.
     */
    async function getJson(route, timeoutMs, controller) {
      const response = await fetchWithTimeout(route, { headers: { accept: 'application/json' } }, timeoutMs, controller)
      return readJson(response)
    }

    /**
     * Send one JSON request.
     * @param route - document-relative route.
     * @param body - JSON body.
     * @param timeoutMs - abort horizon.
     * @param controller - caller-owned controller.
     * @returns the parsed JSON result.
     */
    async function postJson(route, body, timeoutMs, controller) {
      const response = await fetchWithTimeout(
        route,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
        },
        timeoutMs,
        controller,
      )
      return readJson(response)
    }

    /**
     * Read the Host-rendered Markdown transcript of one Session.
     * @param sessionId - the Session to read.
     * @param controller - caller-owned controller.
     * @returns the Markdown text.
     */
    async function readMarkdown(sessionId, controller) {
      const route = `${MARKDOWN_ROUTE}?${new URLSearchParams({ sessionId }).toString()}`
      const response = await fetchWithTimeout(route, { headers: { accept: 'text/markdown' } }, EXPORT_TIMEOUT_MS, controller)
      if (response.status === 404) {
        const error = new Error('markdown-unavailable')
        error.code = 'markdown-unavailable'
        throw error
      }
      if (!response.ok) {
        const error = new Error('markdown-failed')
        error.code = 'markdown-failed'
        throw error
      }
      return response.text()
    }

    /**
     * Clean one candidate file name the same way the Host does, without
     * applying the length cap that only the final stem needs.
     * @param value - raw text.
     * @returns a single path segment stem.
     */
    function sanitizeName(value) {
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
      return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)$/iu.test(stem) ? `${stem}_` : stem
    }

    /**
     * Resolve the final `.md` file name the Host will write.
     * @param value - the raw or edited name.
     * @returns the final name, or an empty string when nothing usable remains.
     */
    function finalName(value) {
      const cleaned = sanitizeName(value)
      if (cleaned === '') return ''
      const withoutExtension = /\.md$/iu.test(cleaned) ? cleaned.slice(0, -3) : cleaned
      const stem = Array.from(withoutExtension).slice(0, 112).join('').trim()
      if (stem === '') return ''
      return `${avoidDeviceName(stem)}.md`
    }

    /**
     * Suggest a default Markdown file name for one Session.
     * @param displayTitle - the row's title, possibly empty.
     * @param sessionId - the Session id used as a fallback.
     * @returns a `.md` file name.
     */
    function defaultFilename(displayTitle, sessionId) {
      return finalName(displayTitle) || finalName(sessionId) || 'session.md'
    }

    /** An original export glyph for the shared context-menu icon slot. */
    function ExportIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': true, focusable: 'false' },
        h('path', {
          d: 'M8 2v7m0 0 3-3M8 9 5 6',
          stroke: 'currentColor',
          'stroke-width': 1.5,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
        h('path', { d: 'M3 11v2.5h10V11', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }),
      )
    }

    /** An original trash glyph for the shared context-menu icon slot. */
    function TrashIcon() {
      return h(
        'svg',
        { viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': true, focusable: 'false' },
        h('path', { d: 'M2.5 4.5h11M6.5 4.5V3h3v1.5', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round' }),
        h('path', {
          d: 'M4 4.5l.7 8.2h6.6l.7-8.2',
          stroke: 'currentColor',
          'stroke-width': 1.5,
          'stroke-linejoin': 'round',
        }),
        h('path', { d: 'M6.6 7v3.6M9.4 7v3.6', stroke: 'currentColor', 'stroke-width': 1.3, 'stroke-linecap': 'round' }),
      )
    }

    const STYLE = `
.dst-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.45)}
.dst-card{position:relative;width:min(480px,100%);max-height:calc(100vh - 48px);overflow:auto;box-sizing:border-box;padding:20px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 18px 48px rgba(0,0,0,.28);font-size:13px;line-height:1.5}
.dst-card:focus,.dst-card:focus-visible{outline:none}
.dst-title{margin:0 28px 6px 0;font-size:15px;font-weight:600}
.dst-close{position:absolute;top:12px;right:12px;width:26px;height:26px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font-size:18px;line-height:1;cursor:pointer}
.dst-close:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dst-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dst-desc{margin:0 0 14px;color:var(--dsw-alias-label-secondary)}
.dst-field{display:block;margin:0 0 12px}
.dst-label{display:block;margin-bottom:6px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dst-row{display:flex;gap:8px;align-items:center}
.dst-input{flex:1 1 auto;min-width:0;box-sizing:border-box;padding:7px 9px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dst-input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dst-input[disabled]{opacity:.6}
.dst-hint{margin:6px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary);word-break:break-all}
.dst-button{flex:0 0 auto;padding:7px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;cursor:pointer}
.dst-button:hover:not([disabled]){background:var(--dsw-alias-bg-layer-2)}
.dst-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dst-button[disabled]{opacity:.5;cursor:default}
.dst-button-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.dst-button-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
.dst-error{margin:0 0 12px;color:var(--dsw-alias-state-error-primary)}
.dst-warning{margin:8px 0 0;color:var(--dsw-alias-state-warn-primary)}
.dst-status{margin:0 0 12px;color:var(--dsw-alias-label-secondary)}
.dst-path{display:block;margin:8px 0 0;padding:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);word-break:break-all;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px}
.dst-footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:16px}
`

    /**
     * The export/delete dialog rendered in the frame overlay.
     * @param props - injected store hook, translated labels, and callbacks.
     * @returns the overlay element, or nothing while closed.
     */
    function SessionToolDialog(props) {
      const { useSessionToolDialog, t } = props
      const { closeDialog, submitExport, submitDelete, chooseFolder, setField } = props
      const state = useSessionToolDialog((value) => value)
      const directoryRef = useRef(null)
      const cardRef = useRef(null)
      const cancelRef = useRef(null)
      const closeRef = useRef(null)
      const returnFocusRef = useRef(null)
      const wasOpenRef = useRef(false)
      const open = state.open === true
      const busy = state.phase === 'loading' || state.phase === 'busy'
      const deleteBusy = busy && state.kind === 'delete'
      const done = state.phase === 'done'
      const deleting = state.kind === 'delete'

      useEffect(() => {
        if (open) {
          if (!wasOpenRef.current) {
            returnFocusRef.current = document.activeElement
            wasOpenRef.current = true
          }
          return
        }
        if (!wasOpenRef.current) return
        wasOpenRef.current = false
        const target = returnFocusRef.current
        returnFocusRef.current = null
        if (target && target.isConnected && typeof target.focus === 'function') target.focus()
      }, [open])

      useEffect(() => {
        if (!open) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape' && !deleteBusy) {
            event.preventDefault()
            closeDialog()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => document.removeEventListener('keydown', onKeyDown, true)
      }, [open, deleteBusy, closeDialog])

      useEffect(() => {
        if (!open) return
        const card = cardRef.current
        if (!card) return
        const active = document.activeElement
        const usable = active !== null && card.contains(active) && active.disabled !== true
        if (usable) return
        if (state.phase === 'ready' && state.kind === 'export' && directoryRef.current) {
          directoryRef.current.focus()
          return
        }
        if (state.phase === 'ready' && state.kind === 'delete' && cancelRef.current) {
          cancelRef.current.focus()
          return
        }
        if (done && closeRef.current) {
          closeRef.current.focus()
          return
        }
        card.focus()
      }, [open, state.phase, state.kind, state.sessionId, done])

      /**
       * Keep keyboard focus inside the dialog while it is open.
       * @param event - the keydown event on the dialog card.
       */
      const trapFocus = (event) => {
        if (event.key !== 'Tab') return
        const card = cardRef.current
        if (!card) return
        const focusable = Array.from(card.querySelectorAll('button:not([disabled]), input:not([disabled])'))
        if (focusable.length === 0) {
          event.preventDefault()
          card.focus()
          return
        }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const index = focusable.indexOf(document.activeElement)
        if (index === -1) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
          return
        }
        if (!event.shiftKey && index === focusable.length - 1) {
          event.preventDefault()
          first.focus()
          return
        }
        if (event.shiftKey && index === 0) {
          event.preventDefault()
          last.focus()
        }
      }

      if (!open) return null

      const title = deleting ? t('dialog.deleteTitle') : t('dialog.exportTitle')
      const description = deleting
        ? t('dialog.deleteDesc', { title: state.displayTitle || state.sessionId })
        : t('dialog.exportDesc', { title: state.displayTitle || state.sessionId })
      const preview = deleting ? '' : finalName(state.filename)

      const onBackdrop = (event) => {
        if (event.target === event.currentTarget && !deleteBusy) closeDialog()
      }
      const onDirectory = (event) => setField('directory', event.target.value)
      const onFilename = (event) => setField('filename', event.target.value)
      const submitOnEnter = (event) => {
        if (event.key !== 'Enter' || busy || done) return
        event.preventDefault()
        submitExport(state.errorCode === 'exists')
      }

      const body = []
      if (deleting) {
        if (done) {
          if (state.resultPath) {
            body.push(h('p', { className: 'dst-status', role: 'status', children: t('status.deleted') }))
            body.push(h('p', { className: 'dst-hint', children: t('status.deletedFrom') }))
            body.push(h('code', { className: 'dst-path', children: state.resultPath }))
          } else {
            body.push(h('p', { className: 'dst-status', role: 'status', children: t('status.deletedRecords') }))
          }
          if (state.warning) {
            body.push(
              h('p', {
                className: 'dst-warning',
                role: 'note',
                children: `${t('status.warning')} ${state.warning}`,
              }),
            )
          }
        } else if (busy) {
          body.push(h('p', { className: 'dst-status', role: 'status', children: t('status.deleting') }))
        }
      } else if (state.phase === 'loading') {
        body.push(h('p', { className: 'dst-status', role: 'status', children: t('status.loading') }))
      } else if (done) {
        body.push(h('p', { className: 'dst-status', role: 'status', children: t('status.exported') }))
        body.push(h('code', { className: 'dst-path', children: state.resultPath }))
      } else {
        body.push(
          h(
            'div',
            { className: 'dst-field' },
            h('label', { className: 'dst-label', htmlFor: 'dst-directory', children: t('field.directory') }),
            h(
              'div',
              { className: 'dst-row' },
              h('input', {
                ref: directoryRef,
                id: 'dst-directory',
                className: 'dst-input',
                type: 'text',
                value: state.directory,
                placeholder: t('field.directoryPlaceholder'),
                spellCheck: false,
                autoComplete: 'off',
                disabled: busy,
                'aria-invalid': state.error ? 'true' : undefined,
                'aria-describedby': state.error ? 'dst-error' : undefined,
                onChange: onDirectory,
                onKeyDown: submitOnEnter,
              }),
              h(
                'button',
                { type: 'button', className: 'dst-button', disabled: busy, onClick: chooseFolder },
                t('action.browse'),
              ),
            ),
          ),
        )
        body.push(
          h(
            'div',
            { className: 'dst-field' },
            h('label', { className: 'dst-label', htmlFor: 'dst-filename', children: t('field.filename') }),
            h('input', {
              id: 'dst-filename',
              className: 'dst-input',
              type: 'text',
              value: state.filename,
              placeholder: t('field.filenamePlaceholder'),
              spellCheck: false,
              autoComplete: 'off',
              disabled: busy,
              'aria-invalid': state.error ? 'true' : undefined,
              'aria-describedby': state.error ? 'dst-error' : undefined,
              onChange: onFilename,
              onKeyDown: submitOnEnter,
            }),
            preview === ''
              ? null
              : h('p', { className: 'dst-hint', children: t('field.preview', { name: preview }) }),
          ),
        )
        if (busy) body.push(h('p', { className: 'dst-status', role: 'status', children: t('status.exporting') }))
      }
      if (state.error) {
        body.push(h('p', { className: 'dst-error', role: 'alert', id: 'dst-error', children: state.error }))
      }

      const footer = []
      if (done) {
        footer.push(
          h(
            'button',
            {
              type: 'button',
              ref: closeRef,
              className: 'dst-button dst-button-primary',
              onClick: closeDialog,
            },
            t('action.close'),
          ),
        )
      } else {
        footer.push(
          h(
            'button',
            { type: 'button', ref: cancelRef, className: 'dst-button', disabled: deleteBusy, onClick: closeDialog },
            t('action.cancel'),
          ),
        )
        if (deleting) {
          footer.push(
            h(
              'button',
              {
                type: 'button',
                className: 'dst-button dst-button-danger',
                disabled: busy,
                onClick: () => submitDelete(),
              },
              t('action.delete'),
            ),
          )
        } else {
          const overwrite = state.errorCode === 'exists'
          footer.push(
            h(
              'button',
              {
                type: 'button',
                className: 'dst-button dst-button-primary',
                disabled: busy,
                onClick: () => submitExport(overwrite),
              },
              overwrite ? t('action.overwrite') : t('action.export'),
            ),
          )
        }
      }

      return h(
        'div',
        { className: 'dst-overlay', onMouseDown: onBackdrop },
        h(
          'div',
          {
            ref: cardRef,
            className: 'dst-card',
            tabIndex: -1,
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dsh-session-tool-title',
            'aria-describedby': 'dsh-session-tool-desc',
            'aria-busy': busy ? 'true' : undefined,
            onMouseDown: (event) => event.stopPropagation(),
            onKeyDown: trapFocus,
          },
          h('style', { children: STYLE }),
          h('h2', { className: 'dst-title', id: 'dsh-session-tool-title', children: title }),
          h('button', {
            type: 'button',
            className: 'dst-close',
            'aria-label': t('action.closeDialog'),
            disabled: deleteBusy,
            onClick: closeDialog,
            children: '×',
          }),
          h('p', { className: 'dst-desc', id: 'dsh-session-tool-desc', children: description }),
          body,
          h('div', { className: 'dst-footer' }, footer),
        ),
      )
    }

    const inject = ['slots', 'locale', 'contextMenus']

    /**
     * Register the menu rows, icons, and overlay dialog.
     * @param ctx - Client plugin context.
     */
    function apply(ctx) {
      const dialog = createStore(CLOSED)
      const t = ctx.locale.bind(NS)
      let inFlight = null
      const workspacesList = () => {
        const service = ctx.get('workspaces')
        return service ? service.list : undefined
      }

      ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-session-tool: dictionaries')

      /**
       * Translate one failure into a user-facing message.
       * @param error - the rejection.
       * @param fallback - key used when the code is unknown.
       * @returns localized text.
       */
      const messageFor = (error, fallback) => {
        const code = error && typeof error === 'object' ? error.code : undefined
        if (typeof code === 'string' && code !== '') {
          const known = `error.${code}`
          const translated = t(known)
          if (translated !== known) return translated
        }
        return t(fallback)
      }

      /**
       * Cancel the in-flight browser request, if any.
       */
      const abortInFlight = () => {
        if (inFlight !== null) {
          inFlight.abort()
          inFlight = null
        }
      }

      const close = () => {
        abortInFlight()
        dialog.set(CLOSED)
      }

      const setField = (field, value) => {
        dialog.update((state) => {
          if (!state.open || (field !== 'directory' && field !== 'filename')) return state
          return { ...state, [field]: value, error: '', errorCode: null }
        })
      }

      /**
       * Open the dialog for one Session row.
       * @param kind - which operation the dialog performs.
       * @param target - the captured menu target.
       */
      const openFor = async (kind, target) => {
        const sessionId = String(target && target.sessionId ? target.sessionId : '')
        if (sessionId === '') return
        const displayTitle = typeof target.displayTitle === 'string' ? target.displayTitle : ''
        dialog.set({
          open: true,
          kind,
          sessionId,
          displayTitle,
          phase: 'ready',
          directory: '',
          filename: defaultFilename(displayTitle, sessionId),
          error: '',
          errorCode: null,
          resultPath: '',
          warning: '',
        })
        if (kind !== 'export') return
        dialog.update((state) => (state.open && state.sessionId === sessionId ? { ...state, phase: 'loading' } : state))
        const controller = new AbortController()
        inFlight = controller
        try {
          const result = await getJson(
            `${DEFAULTS_ROUTE}?${new URLSearchParams({ sessionId, title: displayTitle }).toString()}`,
            DEFAULTS_TIMEOUT_MS,
            controller,
          )
          dialog.update((state) => {
            if (!state.open || state.kind !== 'export' || state.sessionId !== sessionId) return state
            return {
              ...state,
              phase: 'ready',
              directory: typeof result.directory === 'string' ? result.directory : '',
              filename:
                typeof result.filename === 'string' && result.filename !== '' ? result.filename : state.filename,
              error: '',
              errorCode: null,
            }
          })
        } catch (error) {
          dialog.update((state) => {
            if (!state.open || state.kind !== 'export' || state.sessionId !== sessionId) return state
            return {
              ...state,
              phase: 'ready',
              error: messageFor(error, 'error.defaults-failed'),
              errorCode: null,
            }
          })
        } finally {
          if (inFlight === controller) inFlight = null
        }
      }

      /**
       * Ask the Host's directory picker for a folder.
       */
      const chooseFolder = () => {
        const state = dialog.getSnapshot()
        if (!state.open || state.kind !== 'export' || state.phase !== 'ready') return
        const ui = ctx.get('uiWorkspace')
        const pick = ui && typeof ui.pickDirectory === 'function' ? () => ui.pickDirectory() : undefined
        if (!pick) {
          dialog.update((current) => ({ ...current, error: t('error.browse-unavailable'), errorCode: null }))
          return
        }
        Promise.resolve(pick())
          .then((picked) => {
            if (typeof picked !== 'string' || picked === '') return
            dialog.update((current) =>
              current.open && current.kind === 'export' && current.sessionId === state.sessionId
                ? { ...current, directory: picked, error: '', errorCode: null }
                : current,
            )
          })
          .catch(() => {
            dialog.update((current) =>
              current.open && current.kind === 'export' && current.sessionId === state.sessionId
                ? { ...current, error: t('error.browse-failed'), errorCode: null }
                : current,
            )
          })
      }

      /**
       * Read the session transcript, then ask the Host to write it.
       * @param overwrite - whether an existing file may be replaced.
       */
      const submitExport = async (overwrite) => {
        const state = dialog.getSnapshot()
        if (!state.open || state.kind !== 'export' || state.phase === 'busy' || state.phase === 'loading') return
        const directory = state.directory.trim()
        const filename = finalName(state.filename)
        if (directory === '') {
          dialog.update((current) => ({ ...current, error: t('error.empty-directory'), errorCode: null }))
          return
        }
        if (filename === '') {
          dialog.update((current) => ({ ...current, error: t('error.empty-filename'), errorCode: null }))
          return
        }
        dialog.update((current) => ({ ...current, phase: 'busy', error: '', errorCode: null }))
        const controller = new AbortController()
        inFlight = controller
        const settle = (patch) => {
          dialog.update((current) =>
            current.open && current.kind === 'export' && current.sessionId === state.sessionId
              ? { ...current, phase: 'ready', ...patch }
              : current,
          )
        }
        try {
          const markdown = await readMarkdown(state.sessionId, controller)
          const result = await postJson(
            EXPORT_ROUTE,
            {
              sessionId: state.sessionId,
              directory,
              filename,
              markdown,
              overwrite: overwrite === true,
            },
            EXPORT_TIMEOUT_MS,
            controller,
          )
          dialog.update((current) =>
            current.open && current.kind === 'export' && current.sessionId === state.sessionId
              ? {
                  ...current,
                  phase: 'done',
                  error: '',
                  errorCode: null,
                  resultPath: String(result.path || ''),
                  warning: '',
                }
              : current,
          )
        } catch (error) {
          if (inFlight !== controller) return
          settle({ error: messageFor(error, 'error.unknown'), errorCode: error && error.code ? error.code : null })
        } finally {
          if (inFlight === controller) inFlight = null
        }
      }

      /** Move the archived Session's folder to the Recycle Bin. */
      const submitDelete = async () => {
        const state = dialog.getSnapshot()
        if (!state.open || state.kind !== 'delete' || state.phase === 'busy') return
        dialog.update((current) => ({ ...current, phase: 'busy', error: '', errorCode: null }))
        const controller = new AbortController()
        inFlight = controller
        try {
          const result = await postJson(DELETE_ROUTE, { sessionId: state.sessionId }, DELETE_TIMEOUT_MS, controller)
          const warnings = Array.isArray(result.warnings)
            ? result.warnings.filter((line) => typeof line === 'string' && line !== '')
            : []
          dialog.update((current) =>
            current.open && current.kind === 'delete' && current.sessionId === state.sessionId
              ? {
                  ...current,
                  phase: 'done',
                  error: '',
                  errorCode: null,
                  resultPath: String(result.folder || ''),
                  warning: warnings.join(' '),
                }
              : current,
          )
          const sessions = ctx.get('sessions')
          if (sessions && typeof sessions.refresh === 'function') {
            Promise.resolve(sessions.refresh()).catch(() => {})
          }
        } catch (error) {
          if (inFlight !== controller) return
          dialog.update((current) =>
            current.open && current.kind === 'delete' && current.sessionId === state.sessionId
              ? { ...current, phase: 'ready', error: messageFor(error, 'error.unknown'), errorCode: null }
              : current,
          )
        } finally {
          if (inFlight === controller) inFlight = null
        }
      }

      ctx.slots.inject('contextMenu.icon', function* () {
        yield ctx.slots.register({ name: 'contextMenu.icon', key: 'session-tool.export' }, ExportIcon)
        yield ctx.slots.register({ name: 'contextMenu.icon', key: 'session-tool.delete' }, TrashIcon)
      })

      ctx.effect(
        () =>
          ctx.contextMenus.register({
            id: 'session-tool.export',
            target: 'session',
            order: 500,
            observe: () => [ctx.locale],
            resolve: (target) => [
              {
                id: 'export',
                label: t('menu.export'),
                icon: { key: 'session-tool.export' },
                run: () => {
                  Promise.resolve(openFor('export', target)).catch(() => {})
                },
              },
            ],
          }),
        'dsh-session-tool: export row',
      )

      ctx.effect(() => {
        return ctx.contextMenus.register({
          id: 'session-tool.delete',
          target: 'session',
          order: 700,
          observe: () => {
            const list = workspacesList()
            return list ? [list, ctx.locale] : [ctx.locale]
          },
          resolve: (target) => {
            const current = workspacesList()
            if (!current) return []
            const archivedIds = current.getSnapshot().archivedSessionIds
            if (!Array.isArray(archivedIds) || !archivedIds.includes(target.sessionId)) return []
            return [
              {
                id: 'delete',
                label: t('menu.delete'),
                icon: { key: 'session-tool.delete' },
                danger: true,
                separatorBefore: true,
                afterContent: true,
                run: () => {
                  Promise.resolve(openFor('delete', target)).catch(() => {})
                },
              },
            ]
          },
        })
      }, 'dsh-session-tool: delete row')

      ctx.slots.inject('shell.overlay', () =>
        ctx.slots.register(
          {
            name: 'shell.overlay',
            id: 'dsh-session-tool.dialog',
            locale: NS,
            inject: () => ({
              hooks: { sessionToolDialog: dialog },
              closeDialog: close,
              submitExport,
              submitDelete,
              chooseFolder,
              setField,
            }),
          },
          SessionToolDialog,
        ),
      )
    }

    return { inject, apply }
  },
})