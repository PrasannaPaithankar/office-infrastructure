import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom"
import { ListChecks, LogOut, ShieldCheck, Wrench } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SessionProvider, useSession } from "@/lib/session"
import { cn } from "@/lib/utils"
import AdminPage from "@/pages/admin/AdminPage"
import OperatorPage from "@/pages/operator/OperatorPage"
import ToolsPage, { ToolRoute } from "@/pages/tools/ToolsPage"

const tabs = [
  { to: "/admin", label: "Admin", icon: ShieldCheck },
  { to: "/operator", label: "Operator", icon: ListChecks },
  { to: "/tools", label: "Tools", icon: Wrench },
]

/** Sign out for whichever session the current tab uses (admin on Admin, operator on Operator/Tools). */
function SignOut() {
  const { pathname } = useLocation()
  const { admin, adminLogout, operator, operatorLogout } = useSession()
  const onAdmin = pathname.startsWith("/admin")
  const who = onAdmin ? (admin ? "Admin" : null) : operator?.name
  if (!who) return null
  return (
    <div className="ml-auto flex items-center gap-3">
      <span className="hidden text-sm text-muted-foreground sm:inline">{who}</span>
      <Button variant="outline" size="sm" title={`Sign out ${who}`} onClick={onAdmin ? adminLogout : operatorLogout}>
        <LogOut /> <span className="hidden sm:inline">Sign out</span>
      </Button>
    </div>
  )
}

export default function App() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  )
}

function Shell() {
  return (
    <div className="min-h-svh bg-muted/40">
      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-3 sm:gap-6 sm:px-4">
          <nav className="flex items-center gap-1 rounded-lg bg-muted p-1">
            {tabs.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground sm:px-3",
                    isActive && "bg-background text-foreground shadow-sm",
                  )
                }
              >
                <Icon className="size-4" />
                {label}
              </NavLink>
            ))}
          </nav>
          <SignOut />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4 sm:py-8">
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
