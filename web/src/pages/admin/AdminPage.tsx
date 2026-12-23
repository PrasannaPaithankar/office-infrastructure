import { useCallback, useEffect, useState } from "react"
import { Lock, LogOut } from "lucide-react"
import LoginCard from "@/components/LoginCard"
import NotificationList from "@/components/NotificationList"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type Notification } from "@/lib/api"
import EventsPanel from "./EventsPanel"
import OperatorsPanel from "./OperatorsPanel"

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null)
  const [notes, setNotes] = useState<Notification[]>([])

  useEffect(() => {
    api.get<{ authenticated: boolean }>("/auth/me").then((r) => setAuthed(r.authenticated)).catch(() => setAuthed(false))
  }, [])

  const loadNotes = useCallback(() => {
    api.get<Notification[]>("/admin/notifications").then(setNotes).catch(() => {})
  }, [])

  useEffect(() => {
    if (authed) loadNotes()
  }, [authed, loadNotes])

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

  const dismiss = async (id: number) => {
    setNotes((n) => n.filter((x) => x.id !== id))
    await api.post(`/admin/notifications/${id}/read`).catch(() => {})
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
          <p className="text-sm text-muted-foreground">Schedule events and assign client tasks to operators.</p>
        </div>
        <Button variant="outline" onClick={logout}>
          <LogOut /> Sign out
        </Button>
      </div>

      <NotificationList items={notes} onDismiss={dismiss} />

      <Tabs defaultValue="events">
        <TabsList>
          <TabsTrigger value="events">Events</TabsTrigger>
          <TabsTrigger value="operators">Operators</TabsTrigger>
        </TabsList>
        <TabsContent value="events" className="mt-4">
          <EventsPanel onChanged={loadNotes} />
        </TabsContent>
        <TabsContent value="operators" className="mt-4">
          <OperatorsPanel />
        </TabsContent>
      </Tabs>
    </div>
  )
}
