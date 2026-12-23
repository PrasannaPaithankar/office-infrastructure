import { useCallback, useEffect, useState } from "react"
import { Lock, LogOut, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import LoginCard from "@/components/LoginCard"
import NotificationList from "@/components/NotificationList"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, fmtDate, type Notification, type SyncResult, type SyncStatus } from "@/lib/api"
import ClientsPanel from "./ClientsPanel"
import EventsPanel from "./EventsPanel"
import OperatorAnalytics from "./OperatorAnalytics"
import OperatorsPanel from "./OperatorsPanel"

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null)
  const [notes, setNotes] = useState<Notification[]>([])
  const [sync, setSync] = useState<SyncStatus | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [version, setVersion] = useState(0)

  const loadSync = useCallback(() => {
    api.get<SyncStatus>("/admin/sync").then(setSync).catch(() => {})
  }, [])

  useEffect(() => {
    api.get<{ authenticated: boolean }>("/auth/me").then((r) => setAuthed(r.authenticated)).catch(() => setAuthed(false))
  }, [])

  const loadNotes = useCallback(() => {
    api.get<Notification[]>("/admin/notifications").then(setNotes).catch(() => {})
  }, [])

  useEffect(() => {
    if (authed) {
      loadNotes()
      loadSync()
    }
  }, [authed, loadNotes, loadSync, version])

  if (authed === null) return null
  if (!authed) {
    return (
      <LoginCard
        icon={Lock}
        title="Admin sign in"
        description="Enter the admin password to continue."
        fields={[{ name: "password", label: "Password", type: "password", autoComplete: "current-password" }]}
        onSubmit={async (v) => {
          await api.post("/auth/login", v)
          setAuthed(true)
        }}
      />
    )
  }

  const logout = async () => {
    await api.post("/auth/logout")
    setAuthed(false)
  }

  const runSync = async () => {
    setSyncing(true)
    try {
      const r = await api.post<SyncResult>("/admin/sync")
      toast.success("Database synced", {
        description: `Sent ${r.sent} change(s), received ${r.received}.`,
      })
      if (r.skipped.length) toast.warning(`${r.skipped.length} change(s) skipped`, { description: r.skipped.slice(0, 5).join("\n") })
      setVersion((v) => v + 1)
    } catch (e) {
      toast.error("Sync failed", { description: (e as Error).message })
    } finally {
      setSyncing(false)
    }
  }

  const dismiss = async (id: number) => {
    setNotes((n) => n.filter((x) => x.id !== id))
    await api.post(`/admin/notifications/${id}/read`).catch(() => {})
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
            {sync?.mode === "replica" && <Badge variant="secondary">Laptop copy</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">Schedule recurring tasks, manage clients and track operator performance.</p>
        </div>
        <div className="flex items-center gap-2">
          {sync?.enabled && (
            <div className="flex items-center gap-3">
              <span className="hidden text-right text-xs text-muted-foreground sm:block">
                {sync.pending ? `${sync.pending} unsynced change(s)` : "Up to date"}
                <br />
                {sync.last_sync_at ? `Last sync ${fmtDate(sync.last_sync_at)}` : "Never synced"}
              </span>
              <Button variant="outline" onClick={runSync} disabled={syncing}>
                <RefreshCw className={syncing ? "animate-spin" : undefined} /> {syncing ? "Syncing…" : "Sync database"}
              </Button>
            </div>
          )}
          <Button variant="outline" onClick={logout}>
            <LogOut /> Sign out
          </Button>
        </div>
      </div>

      <NotificationList items={notes} onDismiss={dismiss} />

      <Tabs key={version} defaultValue="tasks">
        <TabsList>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          <TabsTrigger value="clients">Clients</TabsTrigger>
          <TabsTrigger value="operators">Operators</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks" className="mt-4">
          <EventsPanel onChanged={loadNotes} />
        </TabsContent>
        <TabsContent value="clients" className="mt-4">
          <ClientsPanel />
        </TabsContent>
        <TabsContent value="operators" className="mt-4">
          <Tabs defaultValue="performance">
            <TabsList variant="line" className="mb-3">
              <TabsTrigger value="performance">Performance</TabsTrigger>
              <TabsTrigger value="manage">Manage</TabsTrigger>
            </TabsList>
            <TabsContent value="performance">
              <OperatorAnalytics />
            </TabsContent>
            <TabsContent value="manage">
              <OperatorsPanel />
            </TabsContent>
          </Tabs>
        </TabsContent>
      </Tabs>
    </div>
  )
}
