import { useEffect, useMemo, useRef } from 'react'
import type { RelPath } from '../../shared/types'
import { api, type RootApi } from '../api'
import { enhance, clearJumpHighlights, closeMaximizedDiagram, JUMP_HIGHLIGHT_MS, renderMarkdown } from '../lib/markdown'
import { relPath } from '../lib/paths'

interface Props {
  content: string
  path: RelPath
  rootApi: RootApi
  query?: string | string[]
  onJumpDone?: () => void
  onNavigate: (path: RelPath) => void
  onSourceChange?: (next: string) => void
}

export function MarkdownView({ content, path, rootApi, query, onJumpDone, onNavigate, onSourceChange }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const appliedQueryRef = useRef<string | string[] | undefined>(undefined)
  const html = useMemo(() => renderMarkdown(content), [content])

  useEffect(() => {
    return () => closeMaximizedDiagram()
  }, [html, path])

  useEffect(() => {
    const root = ref.current
    if (!root) return
    const appliedQuery = appliedQueryRef.current
    appliedQueryRef.current = query
    if (appliedQuery !== query) clearJumpHighlights(root)
    root.dataset.rendered = '0'
    let cancelled = false
    let timer: number | undefined
    enhance(root, path, {
      source: content,
      query,
      rootId: rootApi.rootId,
      onSourceChange,
      rawUrl: rootApi.rawUrl,
      isCancelled: () => cancelled,
    })
      .then(() => {
        if (cancelled) return
        root.dataset.rendered = '1'
        if (!query) return
        timer = window.setTimeout(() => {
          clearJumpHighlights(root)
          onJumpDone?.()
        }, JUMP_HIGHLIGHT_MS)
      })
      .catch((error) => console.error('[mdlite] render', error))
    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [html, path, query, content, onSourceChange, rootApi, onJumpDone])

  const handleClick = (event: React.MouseEvent) => {
    const anchor = (event.target as HTMLElement).closest('a')
    if (!anchor) return
    const target = anchor.dataset.mdPath
    if (target) {
      event.preventDefault()
      onNavigate(relPath(target))
      return
    }
    const url = anchor.dataset.mdUrl
    if (url) {
      event.preventDefault()
      void api.openUrl(url)
      return
    }
    if (!anchor.getAttribute('href')?.startsWith('#')) event.preventDefault()
  }

  return (
    <div
      className="markdown"
      ref={ref}
      data-path={path}
      onClick={handleClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
