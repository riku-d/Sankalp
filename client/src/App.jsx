import React from 'react'
import { UserCircle2, Search, PlusCircle } from 'lucide-react' // optional icons from lucide-react
import Tracker from './components/Tracker'

export default function App() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-slate-100">
      {/* Modern Header */}
      <header className="sticky top-0 z-50 bg-white/70 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-6xl mx-auto flex items-center justify-between p-4">
          {/* Left: Logo + App name */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl  flex items-center justify-center text-white font-bold">
                <img 
                    src="/logo.png" 
                    alt="Sankalp Logo" 
                    className="w-full h-full object-contain" 
                />
            </div>
            <div>
              <h1 className="text-lg md:text-xl font-semibold text-slate-800">Sankalp</h1>
              <p className="hidden md:block text-xs text-slate-500">
                Realtime tracking & analytics
              </p>
            </div>
          </div>

        

          {/* Right: User Avatar */}
          <div className="flex items-center gap-3">
            <div className="hidden md:flex flex-col items-end text-xs">
              <span className="text-slate-700 font-medium">Rohit Dutta</span>
              <span className="text-slate-400">Online</span>
            </div>
            <UserCircle2 className="w-8 h-8 text-slate-500 cursor-pointer hover:text-sky-600" />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto p-6">
        <Tracker />
      </main>
    </div>
  )
}
