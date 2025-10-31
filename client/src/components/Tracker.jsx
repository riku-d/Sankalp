// src/components/Tracker.jsx
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react'
import io from 'socket.io-client'
import { format, getDaysInMonth } from 'date-fns'
import ProtocolRow from './ProtocolRow'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  Line, LineChart, CartesianGrid,
  PieChart, Pie, Cell
} from 'recharts'

const SOCKET_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:4000'
const API_BASE = import.meta.env.VITE_SERVER_URL || 'http://localhost:4000'

function defaultMonthKey(date = new Date()){
  return format(date, 'yyyy-MM')
}
function defaultDateKey(date = new Date()){
  return format(date, 'yyyy-MM-dd')
}

export default function Tracker(){
  const [socket, setSocket] = useState(null)

  // mode: 'monthly' | 'daily'
  const [mode, setMode] = useState('monthly')

  const [selectedMonth, setSelectedMonth] = useState(defaultMonthKey())
  const [selectedDate, setSelectedDate] = useState(defaultDateKey())

  const [protocols, setProtocols] = useState([]) // protocols include { id, name, type, scope, days: { '2025-10-03': 1 } }
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  // page window state
  const [windowStartDay, setWindowStartDay] = useState(1) // 1-based
  const [visibleCount, setVisibleCount] = useState(10)   // computed from container width

  // refs for measuring layout
  const tableContainerRef = useRef(null)

  // sizing constants (tweak to taste)
  const MIN_PROTOCOL_PX = 120    // smallest width for protocol column (when tight)
  const MAX_PROTOCOL_PX = 224    // default desktop width (~w-56)
  const CELL_MIN_PX = 40         // estimated minimum width per day column (including spacing)
  const CELL_MAX_PX = 64         // maximum width (desktop)

  // Adjust visibleCount based on available width using ResizeObserver
  useEffect(() => {
    const el = tableContainerRef.current
    if (!el) {
      // fallback: set default visible count by window width
      const fallback = window.innerWidth < 640 ? 6 : window.innerWidth < 1024 ? 8 : 10
      setVisibleCount(fallback)
      return
    }

    const compute = () => {
      // measure container inner width (padding already present, use clientWidth)
      const containerWidth = el.clientWidth || window.innerWidth
      // keep some padding margin
      const usable = Math.max(240, containerWidth - 64) // avoid negative
      // choose protocol width depending on usable space
      // smaller screens -> reduce protocol width
      const protocolPx = Math.max(MIN_PROTOCOL_PX, Math.min(MAX_PROTOCOL_PX, Math.round(usable * 0.18)))
      // choose a cell width (try to fit reasonably)
      const idealCellPx = usable > 900 ? CELL_MAX_PX : CELL_MIN_PX
      const availableForCells = usable - protocolPx
      const count = Math.max(1, Math.floor(availableForCells / idealCellPx))
      setVisibleCount(count)
      // also ensure windowStartDay is valid (adjust if needed)
      setWindowStartDay(s => Math.min(s, Math.max(1, Math.max(1, /*max start*/ Math.max(1, Math.max(1, Math.ceil((getDaysInMonth(new Date(selectedMonth + '-01')) - count + 1))))))))
    }

    // Use ResizeObserver when available for accurate container measurements
    let ro
    try {
      ro = new ResizeObserver(() => compute())
      ro.observe(el)
    } catch (e) {
      // fallback to window resize
      window.addEventListener('resize', compute)
    }

    // initial compute
    compute()

    return () => {
      try { ro && ro.disconnect() } catch (e) {}
      window.removeEventListener('resize', compute)
    }
  }, [tableContainerRef, selectedMonth])

  // whenever month or mode changes reset window to start
  useEffect(() => setWindowStartDay(1), [selectedMonth, mode, visibleCount])

  // socket setup (one-shot)
  useEffect(()=>{
    const s = io(SOCKET_URL, { transports: ['websocket', 'polling'] })
    setSocket(s)

    s.on('cell_updated', ({ protocolId, dateKey, value }) => {
      setProtocols(prev => {
        const copy = prev.map(p => ({ ...p, days: { ...(p.days||{}) } }))
        const p = copy.find(x => x.id === protocolId)
        if(!p) return prev
        if(value === null || value === undefined) delete p.days[dateKey]
        else p.days[dateKey] = value
        return copy
      })
    })

    s.on('protocol_added', (protocol) => {
      // if protocol already present ignore
      setProtocols(prev => {
        if(prev.some(p => p.id === protocol.id)) return prev
        return [...prev, { ...protocol, days: protocol.days || {} }]
      })
    })

    s.on('protocol_removed', ({ id }) => {
      setProtocols(prev => prev.filter(p => p.id !== id))
    })

    s.on('state', (data) => {
      if(data && Array.isArray(data.protocols)){
        setProtocols(data.protocols.map(p => ({ ...p, days: p.days || {} })))
      }
    })

    return ()=> s.disconnect()
  },[])

  // fetch state when mode or selection changes
  const fetchState = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      if(mode === 'monthly'){
        const res = await fetch(`${API_BASE}/api/state?mode=monthly&month=${selectedMonth}`)
        const data = await res.json()
        setProtocols((data.protocols||[]).map(p=> ({ ...p, days: p.days || {} })))
      } else {
        const res = await fetch(`${API_BASE}/api/state?mode=daily&date=${selectedDate}`)
        const data = await res.json()
        setProtocols((data.protocols||[]).map(p=> ({ ...p, days: p.days || {} })))
      }
    } catch (err) {
      console.error(err)
      setError('Failed to load data from server.')
    } finally {
      setLoading(false)
    }
  }, [mode, selectedMonth, selectedDate])

  useEffect(()=>{ fetchState() }, [fetchState])

  // helpers
  const daysInMonth = useMemo(()=>{
    if(mode !== 'monthly') return 0
    const [y, m] = selectedMonth.split('-').map(Number)
    return getDaysInMonth(new Date(y, m-1))
  }, [selectedMonth, mode])

  // compute visible days based on windowStartDay and visibleCount
  const visibleDays = useMemo(()=> {
    if(mode !== 'monthly') return []
    const start = Math.max(1, Math.min(windowStartDay, daysInMonth))
    const end = Math.min(daysInMonth, start + visibleCount - 1)
    const arr = []
    for(let d = start; d <= end; d++) arr.push(d)
    return arr
  }, [windowStartDay, visibleCount, daysInMonth, mode])

  const canPrev = visibleDays.length > 0 && visibleDays[0] > 1
  const canNext = visibleDays.length > 0 && visibleDays[visibleDays.length-1] < daysInMonth
  const goPrev = () => setWindowStartDay(s => Math.max(1, s - visibleCount))
  const goNext = () => setWindowStartDay(s => Math.min(Math.max(1, daysInMonth - visibleCount + 1), s + visibleCount))

  // utility: convert day number to dateKey like "2025-10-03"
  function monthDayToDateKey(monthKey, day){
    const [y, m] = monthKey.split('-')
    return `${y}-${m}-${String(day).padStart(2,'0')}`
  }

  // optimistic toggle cell
  async function toggleCell(protocolId, day){
    const dateKey = mode === 'monthly' ? monthDayToDateKey(selectedMonth, day) : selectedDate

    const p = protocols.find(x => x.id === protocolId)
    const cur = p && (p.days || {})[dateKey]
    const next = cur === undefined ? 1 : (cur === 1 ? -1 : undefined)
    const nextValue = next === undefined ? null : next

    setProtocols(prev => {
      const copy = prev.map(x => ({ ...x, days: { ...(x.days||{}) } }))
      const target = copy.find(x => x.id === protocolId)
      if(!target) return prev
      if(nextValue === null) delete target.days[dateKey]
      else target.days[dateKey] = nextValue
      return copy
    })

    try {
      if(mode === 'monthly'){
        socket && socket.emit('update_monthly', { month: selectedMonth, protocolId, day, value: nextValue })
        await fetch(`${API_BASE}/api/cell`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ protocolId, date: dateKey, value: nextValue })
        })
      } else {
        socket && socket.emit('update_daily', { date: selectedDate, protocolId, value: nextValue })
        await fetch(`${API_BASE}/api/cell`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ protocolId, date: dateKey, value: nextValue })
        })
      }
    } catch (err) {
      console.error('failed to persist cell', err)
      fetchState()
    }
  }

  // add protocol
  async function addProtocol(name, options = { scopeType: 'scoped' }){
    if(!name || !name.trim()) return
    const type = mode === 'monthly' ? 'monthly' : 'daily'
    let scope = null
    if(options.scopeType === 'scoped') scope = (type === 'monthly') ? selectedMonth : selectedDate
    const payload = { name: name.trim(), type, scope }
    try {
      const res = await fetch(`${API_BASE}/api/protocol`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      const created = await res.json()
      if (!res.ok) {
        setError(created && created.error ? created.error : 'Failed to add protocol')
        return
      }
    } catch (err) {
      console.error(err)
      setError('Failed to add protocol.')
    }
  }

  // remove protocol
  async function removeProtocol(id){
    const prev = protocols
    setProtocols(p => p.filter(x => x.id !== id))
    try {
      await fetch(`${API_BASE}/api/protocol/${id}`, { method: 'DELETE' })
    } catch (err) {
      console.error(err)
      setProtocols(prev)
      setError('Failed to remove protocol.')
    }
  }

  // analytics
  const protocolTotals = useMemo(()=> {
    return protocols.map(p=>{
      if(mode === 'monthly'){
        const count = Object.entries(p.days || {}).filter(([dateKey, val])=>{
          return dateKey.startsWith(selectedMonth) && val === 1
        }).length
        return { name: p.name, total: count }
      } else {
        const val = (p.days || {})[selectedDate] === 1 ? 1 : 0
        return { name: p.name, total: val }
      }
    })
  }, [protocols, selectedMonth, selectedDate, mode])

  const dayTotals = useMemo(()=> {
    if(mode !== 'monthly') return []
    const res = []
    for(let d=1; d<=daysInMonth; d++){
      const dateKey = monthDayToDateKey(selectedMonth, d)
      let sum = 0
      protocols.forEach(p=>{ if((p.days||{})[dateKey] === 1) sum++ })
      res.push({ day: d, total: sum })
    }
    return res
  }, [protocols, daysInMonth, selectedMonth, mode])

  // completion pie data (daily)
  const completionPieData = useMemo(() => {
    if (mode === 'daily') {
      const total = protocols.length
      const completed = protocols.filter(p => (p.days || {})[selectedDate] === 1).length
      const remaining = Math.max(0, total - completed)
      return [
        { name: 'Completed', value: completed, color: '#10b981' },
        { name: 'Remaining', value: remaining, color: '#e5e7eb' }
      ]
    } else {
      return [{ name: 'Empty', value: 0, color: '#e5e7eb' }]
    }
  }, [mode, protocols, selectedDate])

  // compute protocol column width to reduce text size on small available counts
  const protocolColumnPx = useMemo(() => {
    // reduce protocol column as visibleCount grows big (tight)
    const base = Math.max(MIN_PROTOCOL_PX, Math.min(MAX_PROTOCOL_PX, Math.round(MAX_PROTOCOL_PX - (visibleCount - 6) * 8)))
    return base
  }, [visibleCount])

  return (
    <div className="min-h-screen p-4 md:p-8 bg-slate-50">
      <div className="max-w-6xl mx-auto">
        <header className="bg-white/60 backdrop-blur-sm rounded-2xl p-4 md:p-5 shadow-sm border border-slate-100">
        <div className="max-w-6xl mx-auto flex flex-col md:flex-row md:items-center gap-4">
            {/* Left: Title */}
            <div className="flex-1 min-w-0">
            <h1 className="text-lg md:text-2xl font-semibold text-slate-900 leading-tight">Habit Tracker</h1>

            {/* allow wrapping (don't use truncate), ensure container can shrink with min-w-0 */}
            <p className="text-sm text-slate-500 mt-1">
                Track monthly & daily protocols with realtime sync and visuals.
            </p>
            </div>

            {/* Right: Controls */}
            <div className="w-full md:w-auto">
            <div className="flex flex-wrap items-center gap-3 justify-end">

                {/* Mode selector */}
                <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600 hidden md:inline" htmlFor="mode-select">Mode</label>
                <select
                    id="mode-select"
                    value={mode}
                    onChange={e => setMode(e.target.value)}
                    className="text-sm border rounded px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-sky-200"
                    aria-label="Choose mode"
                >
                    <option value="monthly">Monthly</option>
                    <option value="daily">Daily</option>
                </select>
                </div>

                {/* Date / Month control */}
                {mode === 'monthly' ? (
                <div className="flex items-center gap-2">
                    <label className="sr-only" htmlFor="month-input">Select month</label>
                    <div className="flex items-center gap-2 border rounded px-2 py-1.5">
                    <svg className="w-4 h-4 text-slate-500" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path d="M8 2v2M16 2v2M3 9h18M4 21h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1z" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                    <input
                        id="month-input"
                        type="month"
                        value={selectedMonth}
                        onChange={e => setSelectedMonth(e.target.value)}
                        className="text-sm bg-transparent outline-none"
                        aria-label="Select month"
                    />
                    </div>
                </div>
                ) : (
                <div className="flex items-center gap-2">
                    <label className="sr-only" htmlFor="date-input">Select date</label>
                    <div className="flex items-center gap-2 border rounded px-2 py-1.5">
                    <svg className="w-4 h-4 text-slate-500" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path d="M8 2v2M16 2v2M3 9h18M4 21h16a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1z" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                    <input
                        id="date-input"
                        type="date"
                        value={selectedDate}
                        onChange={e => setSelectedDate(e.target.value)}
                        className="text-sm bg-transparent outline-none"
                        aria-label="Select date"
                    />
                    </div>
                </div>
                )}

                {/* Add protocol controls — wrapped to keep layout stable */}
                <div className="ml-0 md:ml-2 w-full md:w-auto">
                <AddProtocol onAdd={addProtocol} mode={mode} />
                </div>

            </div>
            </div>
        </div>
        </header>



        <section className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6">
          <div className="bg-white rounded-2xl shadow p-4 overflow-hidden">
            {/* table area */}
            <div ref={tableContainerRef} className="overflow-x-auto -mx-4 px-4">
              {loading ? (
                <div className="py-12 text-center text-slate-500">Loading...</div>
              ) : (
                <>
                  {mode === 'monthly' ? (
                    <>
                      {/* window controls */}
                      <div className="flex items-center justify-between mb-2">
                        <div className="text-sm text-slate-600">Showing days {visibleDays[0] ?? 0} — {visibleDays[visibleDays.length-1] ?? 0} of {daysInMonth}</div>
                        <div className="flex items-center gap-2">
                          <button onClick={goPrev} disabled={!canPrev} className="px-3 py-1 border rounded disabled:opacity-40">Prev</button>
                          <button onClick={goNext} disabled={!canNext} className="px-3 py-1 border rounded disabled:opacity-40">Next</button>
                        </div>
                      </div>

                      <table className="min-w-[320px] w-full table-fixed border-separate" style={{ borderSpacing: 0 }}>
                        <thead className="bg-white">
                          <tr>
                            <th
                              className="sticky left-0 z-10 bg-white border-b border-slate-100 p-3 text-left"
                              style={{ width: protocolColumnPx }}
                            >
                              Protocol
                            </th>
                            {visibleDays.map(day => (
                              <th key={day} className="border-b border-slate-100 p-2 text-center text-xs">{day}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {protocols.map(p => (
                            <ProtocolRow
                              key={p.id}
                              protocol={p}
                              visibleDays={visibleDays}
                              onToggle={(protocolId, day) => toggleCell(protocolId, day)}
                              onRemove={()=>removeProtocol(p.id)}
                              mode="monthly"
                              monthKey={selectedMonth}
                              protocolColumnWidth={protocolColumnPx}
                            />
                          ))}
                          {protocols.length === 0 && (
                            <tr><td colSpan={visibleDays.length + 1} className="p-6 text-center text-slate-500">No protocols for this month yet.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </>
                  ) : (
                    <table className="w-full">
                      <thead>
                        <tr>
                          <th className="border-b p-3 text-left w-3/4">Protocol</th>
                          <th className="border-b p-3 text-center">Today</th>
                        </tr>
                      </thead>
                      <tbody>
                        {protocols.map(p => (
                          <ProtocolRow
                            key={p.id}
                            protocol={p}
                            daysInMonth={1}
                            onToggle={() => toggleCell(p.id)}
                            onRemove={() => removeProtocol(p.id)}
                            mode="daily"
                            dateKey={selectedDate}
                          />
                        ))}
                        {protocols.length === 0 && (
                          <tr><td colSpan={2} className="p-6 text-center text-slate-500">No daily protocols for this date yet.</td></tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </>
              )}
            </div>
          </div>

          <aside className="space-y-4">
            {/* first panel: monthly -> BarChart, daily -> Pie */}
            <div className="bg-white rounded-2xl shadow p-4">
              <h3 className="text-sm font-medium mb-2">{mode === 'monthly' ? 'Protocol totals' : `Completion — ${selectedDate}`}</h3>
              <div style={{ height: 200 }}>
                <ResponsiveContainer>
                  {mode === 'monthly' ? (
                    <BarChart data={protocolTotals}>
                      <XAxis dataKey="name" tick={{fontSize: 12}} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="total" radius={[6,6,0,0]} />
                    </BarChart>
                  ) : (
                    <PieChart>
                      <Pie
                        data={completionPieData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={36}
                        outerRadius={72}
                        paddingAngle={4}
                        isAnimationActive={false}
                      >
                        {completionPieData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  )}
                </ResponsiveContainer>

                <div className="mt-4 text-sm text-slate-600">
                  {mode === 'daily' ? (
                    <>{completionPieData[0].value} / {protocols.length} completed today</>
                  ) : (
                    <>
                      {(() => {
                        const totalCompleted = protocolTotals.reduce((acc, p) => acc + p.total, 0)
                        const possible = protocols.length * Math.max(1, daysInMonth)
                        return <>Completed total: <strong>{totalCompleted}</strong> — slots: <strong>{possible}</strong></>
                      })()}
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* second panel: day-wise or daily overview */}
            <div className="bg-white rounded-2xl shadow p-4">
              <h3 className="text-sm font-medium mb-2">{mode === 'monthly' ? 'Day-wise totals (month)' : 'Daily overview'}</h3>
              <div style={{ height: 200 }}>
                <ResponsiveContainer>
                  {mode === 'monthly' ? (
                    <LineChart data={dayTotals}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="day" tick={{fontSize: 12}} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Line type="monotone" dataKey="total" strokeWidth={2} dot={false} stroke="#0ea5a4" />
                    </LineChart>
                  ) : (
                    <BarChart data={protocolTotals}>
                      <XAxis dataKey="name" tick={{fontSize: 11}} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="total" radius={[4,4,0,0]} />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>

            {/* small help / legend */}
            <div className="bg-white rounded-2xl shadow p-3 text-xs text-slate-500">
              <div className="flex items-center gap-2">
                <span className="w-3 h-3 bg-green-100 rounded-sm border"></span> Completed
                <span className="w-3 h-3 bg-red-100 rounded-sm border ml-3"></span> Missed / Cross
              </div>
              <div className="mt-2">Tip: Tap cells to cycle ✔ → ✖ → empty. Use the scope selector when adding a protocol to make it global or scoped to the chosen date/month.</div>
            </div>
          </aside>
        </section>

        {error && <div className="mt-4 text-sm text-red-500">{error}</div>}
      </div>
    </div>
  )
}

/* AddProtocol inline component */
function AddProtocol({ onAdd, mode }){
  const [v, setV] = useState('')
  const [scopeType, setScopeType] = useState('scoped') // 'scoped' or 'global'

  return (
    // allow wrapping on very small screens; align items center on larger
    <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
      {/* input shrinks but has a max width so it doesn't overflow */}
      <input
        value={v}
        onChange={e=>setV(e.target.value)}
        placeholder={`New protocol (${mode === 'monthly' ? 'monthly' : 'daily'})`}
        className="flex-1 min-w-0 max-w-[220px] sm:max-w-[320px] border rounded px-3 py-1 text-sm shadow-sm"
        aria-label="New protocol name"
      />

      <select
        value={scopeType}
        onChange={e=>setScopeType(e.target.value)}
        className="border rounded px-2 py-1 text-sm"
        aria-label="Protocol scope"
      >
        <option value="scoped">{mode === 'monthly' ? 'This month' : 'This date'}</option>
        <option value="global">Global</option>
      </select>

      <button
        onClick={()=>{ if(v.trim()){ onAdd(v.trim(), { scopeType }); setV('') } }}
        className="bg-sky-600 text-white px-3 py-1 rounded text-sm shadow-sm hover:bg-sky-700 transition flex-shrink-0"
        aria-label="Add protocol"
      >
        Add
      </button>
    </div>
  )

}
