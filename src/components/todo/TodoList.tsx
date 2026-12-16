import { useMemo, useState } from 'react'
import { useTodoStore } from '@/store/useTodoStore'
import { useVisibleTodos } from './useVisibleTodos'
import type { Todo } from '@/types/todo'
import { TodoItem } from './TodoItem'
import { TodoDetailModal } from './TodoDetailModal'

export function TodoList() {
  const { filter, reorderTodo, today } = useTodoStore()
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [selectedTodo, setSelectedTodo] = useState<Todo | null>(null)
  const { visible } = useVisibleTodos()

  const filtered = useMemo(() => {
    return filter === 'today' ? visible.filter((todo) => todo.dueDate === today) : visible
  }, [visible, filter, today])

  const handleDrop = (targetId: string) => {
    if (draggedId) reorderTodo(draggedId, targetId)
    setDraggedId(null)
  }

  return (
    <>
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-14 text-zinc-400 dark:text-zinc-500">
          <svg className="mb-3 h-11 w-11 opacity-40" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2" />
          </svg>
          <p className="text-[11px]">{filter === 'today' ? '오늘 등록된 할 일이 없습니다' : '할 일이 없습니다'}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {filtered.map((todo) => (
            <TodoItem
              key={todo.id}
              todo={todo}
              onOpen={setSelectedTodo}
              onDragStart={setDraggedId}
              onDragEnd={() => setDraggedId(null)}
              onDrop={handleDrop}
            />
          ))}
        </ul>
      )}
      {selectedTodo && (
        <TodoDetailModal
          todo={selectedTodo}
          onClose={() => setSelectedTodo(null)}
        />
      )}
    </>
  )
}
