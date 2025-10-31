// src/components/ProtocolRow.jsx
import React, { useCallback, useMemo } from 'react'

/**
 * ProtocolRow
 *
 * Props:
 * - protocol: { id, name, days: { '2025-10-03': 1, ... }, scope? }
 * - daysInMonth: number (fallback if visibleDays not provided)
 * - visibleDays: array of day numbers to render (preferred)
 * - onToggle: function(protocolId, day?) -> toggles a cell
 * - onRemove: function(protocolId) -> removes protocol
 * - mode: 'monthly' | 'daily'
 * - monthKey: 'YYYY-MM'
 * - dateKey: 'YYYY-MM-DD'
 */
function ProtocolRow({
  protocol = {},
  daysInMonth = 0,
  visibleDays = null,
  onToggle,
  onRemove,
  mode = 'monthly',
  monthKey = '',
  dateKey = ''
}) {
  const pad = (n) => String(n).padStart(2, '0')

  // build the day list: prefer visibleDays (managed by Tracker)
  const days = useMemo(() => {
    if (mode === 'monthly') {
      if (Array.isArray(visibleDays) && visibleDays.length > 0) return visibleDays
      // fallback: full month
      return Array.from({ length: Math.max(0, daysInMonth) }).map((_, idx) => idx + 1)
    }
    return []
  }, [mode, daysInMonth, visibleDays])

  const daysMap = protocol && protocol.days ? protocol.days : {}

  const valueForDay = useCallback((day) => {
    if (!monthKey) return undefined
    const dk = `${monthKey}-${pad(day)}`
    return daysMap[dk]
  }, [daysMap, monthKey])

  const valueForDateKey = useCallback((dk) => {
    return daysMap[dk]
  }, [daysMap])

  const handleCellToggle = useCallback((ev, day) => {
    ev?.preventDefault?.()
    ev?.stopPropagation?.()
    if (typeof onToggle === 'function') {
      if (mode === 'monthly') onToggle(protocol.id, day)
      else onToggle(protocol.id)
    }
  }, [onToggle, protocol, mode])

  const handleRemoveClick = useCallback((ev) => {
    ev.stopPropagation()
    if (typeof onRemove === 'function') {
      try { onRemove(protocol.id) } catch (e) { console.error('onRemove error', e) }
    }
  }, [onRemove, protocol])

  // td base classes - table friendly (not flex column)
  const tdBase = 'border p-1 text-center cursor-pointer select-none w-8 h-8 align-middle'
  const stateClass = (v) => (v === 1 ? 'bg-green-100 text-green-800' : (v === -1 ? 'bg-red-100 text-red-800' : 'bg-white'))

  return (
    <tr>
      {/* sticky left column */}
      <td className="sticky left-0 z-10 bg-white border p-3 align-top w-56">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-medium truncate" title={protocol.name}>{protocol.name}</div>
            {protocol.scope && <div className="text-xs text-slate-400 mt-0.5 truncate">{protocol.scope}</div>}
          </div>
          <button
            type="button"
            onClick={handleRemoveClick}
            className="text-red-500 text-xs hover:underline ml-2"
            aria-label={`Remove protocol ${protocol.name}`}
            title="Remove"
          >
            Remove
          </button>
        </div>
      </td>

      {/* monthly mode: one <td> per visible day */}
      {mode === 'monthly' ? (
        days.map(day => {
          const v = valueForDay(day)
          const dateKeyForCell = monthKey ? `${monthKey}-${pad(day)}` : ''
          return (
            <td
              key={day}
              className={`${tdBase} ${stateClass(v)}`}
              onClick={(e) => handleCellToggle(e, day)}
              role="button"
              tabIndex={0}
              title={dateKeyForCell}
              aria-label={`Toggle day ${day} for ${protocol.name}`}
            >
              <span className="text-sm pointer-events-none">{v === 1 ? '✔' : (v === -1 ? '✖' : '')}</span>
            </td>
          )
        })
      ) : (
        // daily mode: single cell column (Tracker provides dateKey)
        <td
          className={`${tdBase} ${stateClass(valueForDateKey(dateKey))} w-20`}
          onClick={(e) => handleCellToggle(e)}
          role="button"
          tabIndex={0}
          title={dateKey}
          aria-label={`Toggle ${dateKey} for ${protocol.name}`}
        >
          <span className="text-sm pointer-events-none">
            {valueForDateKey(dateKey) === 1 ? '✔' : (valueForDateKey(dateKey) === -1 ? '✖' : '')}
          </span>
        </td>
      )}
    </tr>
  )
}

export default React.memo(ProtocolRow)
