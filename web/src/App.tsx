import { NavLink, Navigate, Route, Routes } from "react-router-dom"
import { CalendarClock, ListChecks, ShieldCheck, Wrench } from "lucide-react"
import { cn } from "@/lib/utils"
import AdminPage from "@/pages/admin/AdminPage"
import OperatorPage from "@/pages/operator/OperatorPage"
import ToolsPage, { ToolRoute } from "@/pages/tools/ToolsPage"

const tabs = [
  { to: "/admin", label: "Admin", icon: ShieldCheck },
  { to: "/operator", label: "Operator", icon: ListChecks },
  { to: "/tools", label: "Tools", icon: Wrench },
]

export default function App() {
  return (
    <div className="min-h-svh bg-muted/40">
      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
          <div className="flex items-center gap-2 font-semibold">
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <CalendarClock className="size-4" />
            </div>
            <span className="hidden sm:inline">Event Scheduler</span>
          </div>
          <nav className="flex items-center gap-1 rounded-lg bg-muted p-1">
            {tabs.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground",
                    isActive && "bg-background text-foreground shadow-sm",
                  )
                }
              >
                <Icon className="size-4" />
                {label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Routes>
          <Route path="/" element={<Navigate to="/operator" replace />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/operator" element={<OperatorPage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/tools/:toolId" element={<ToolRoute />} />
          <Route path="*" element={<Navigate to="/operator" replace />} />
        </Routes>
      </main>
    </div>
  )
}
