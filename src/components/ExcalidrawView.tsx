import { useCallback, useEffect, useMemo, useRef, type ComponentProps } from 'react'
import { Excalidraw } from '@excalidraw/excalidraw'
import type { RelPath } from '../../shared/types'
import { sameScene, sceneSnapshot, type SceneSnapshot } from '../lib/excalidrawScene'
import '@excalidraw/excalidraw/index.css'

interface Props {
  path: RelPath
  content: string
  editing: boolean
  onChange: (value: string) => void
}

type SceneChange = NonNullable<ComponentProps<typeof Excalidraw>['onChange']>

function parseScene(content: string) {
  try {
    const data = JSON.parse(content)
    if (!data || !Array.isArray(data.elements)) return { elements: [], appState: { viewBackgroundColor: '#ffffff' }, files: {} }
    return {
      elements: data.elements,
      appState: {
        viewBackgroundColor: data.appState?.viewBackgroundColor ?? '#ffffff',
        gridSize: data.appState?.gridSize ?? null,
      },
      files: data.files ?? {},
      scrollToContent: true,
    }
  } catch {
    return { elements: [], appState: { viewBackgroundColor: '#ffffff' }, files: {} }
  }
}

function serialize(elements: readonly unknown[], appState: { viewBackgroundColor?: string; gridSize?: number | null }, files: Record<string, unknown>) {
  return JSON.stringify(
    {
      type: 'excalidraw',
      version: 2,
      source: 'https://excalidraw.com',
      elements,
      appState: {
        viewBackgroundColor: appState.viewBackgroundColor ?? '#ffffff',
        gridSize: appState.gridSize ?? null,
      },
      files,
    },
    null,
    2,
  )
}

export default function ExcalidrawView({ path, content, editing, onChange }: Props) {
  const initialData = useMemo(() => parseScene(content), [path])
  const bootRef = useRef(true)
  const firstChangeRef = useRef(true)
  const editingRef = useRef(editing)
  editingRef.current = editing
  const changeRef = useRef(onChange)
  changeRef.current = onChange
  const sceneRef = useRef<SceneSnapshot | null>(null)
  if (sceneRef.current === null) {
    sceneRef.current = sceneSnapshot(
      initialData.elements as readonly Record<string, unknown>[],
      initialData.appState,
      initialData.files as Record<string, unknown>,
    )
  }
  const hostRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bootRef.current = true
    firstChangeRef.current = true
    const timer = setTimeout(() => {
      bootRef.current = false
    }, 900)
    return () => clearTimeout(timer)
  }, [path])

  // Excalidraw reports every store update here, including zoom and scroll.
  // sameScene is allocation-free, so moving the view costs one cheap pass over
  // the elements instead of a signature string and a JSON write.
  const handleChange = useCallback<SceneChange>(
    (elements, appState, files) => {
      if (!editingRef.current) return
      const sceneElements = elements as readonly Record<string, unknown>[]
      const nextFiles = files as Record<string, unknown>
      if (sameScene(sceneRef.current!, sceneElements, appState, nextFiles)) return
      sceneRef.current = sceneSnapshot(sceneElements, appState, nextFiles)
      if (bootRef.current && firstChangeRef.current) {
        firstChangeRef.current = false
        return
      }
      changeRef.current(serialize(elements, appState, nextFiles))
    },
    [],
  )

  return (
    <div className="excalidraw-host" ref={hostRef}>
      <Excalidraw
        theme="light"
        initialData={initialData}
        viewModeEnabled={!editing}
        onChange={handleChange}
      />
    </div>
  )
}
