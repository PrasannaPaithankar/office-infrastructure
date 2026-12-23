import { useCallback, useEffect, useMemo, useState } from "react"
import { CalendarClock, CheckCircle2, ClipboardList, LogOut } from "lucide-react"
import { toast } from "sonner"
import NotificationList from "@/components/NotificationList"
import { StatusBadge } from "@/components/StatusBadge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, detailText, fmtDate, type Notification, type TaskList } from "@/lib/api"
import { cn } from "@/lib/utils"
import { OperatorLogin, useOperatorSession } from "./session"

export default function OperatorPage() {
  const { operator, login, logout, loading } = useOperatorSession()
  const [lists, setLists] = useState<TaskList[]>([])
  const [notes, setNotes] = useState<Notification[]>([])

  const load = useCallback(() => {
    api.get<TaskList[]>("/operator/lists").then(setLists).catch(() => {})
    api.get<Notification[]>("/operator/notifications").then(setNotes).catch(() => {})
  }, [])

  useEffect(() => {
    if (!operator) return
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [operator, load])

  const active = useMemo(() => lists.filter((l) => l.status === "active"), [lists])
  const past = useMemo(() => lists.filter((l) => l.status === "closed"), [lists])
  const openCount = active.reduce((n, l) => n + l.tasks.filter((t) => t.status === "open").length, 0)

  if (loading) return null
  if (!operator) return <OperatorLogin onLogin={login} />

  const toggle = async (listId: number, taskId: number, completed: boolean) => {
    setLists((ls) =>
      ls.map((l) =>
        l.id !== listId ? l : {
          ...l,
          tasks: l.tasks.map((t) =>
            t.id !== taskId ? t : { ...t, status: completed ? "completed" : l.status === "closed" ? "incomplete" : "open" },
          ),
        },
      ),
    )
    try {
      await api.patch(`/operator/tasks/${taskId}`, { completed })
    } catch (e) {
      toast.error((e as Error).message)
      load()
    }
  }

  const dismiss = async (id: number) => {
    setNotes((n) => n.filter((x) => x.id !== id))
    await api.post(`/operator/notifications/${id}/read`).catch(() => {})
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Hi, {operator.name.split(" ")[0]}</h1>
          <p className="text-sm text-muted-foreground">
            {openCount ? `You have ${openCount} open task${openCount === 1 ? "" : "s"}.` : "You're all caught up."}
          </p>
        </div>
        <Button variant="outline" onClick={logout}>
          <LogOut /> Sign out
        </Button>
      </div>

      <NotificationList items={notes} onDismiss={dismiss} />

      <Tabs defaultValue="active">
        <TabsList>
          <TabsTrigger value="active">Active ({active.length})</TabsTrigger>
          <TabsTrigger value="past">Past ({past.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="active" className="mt-4">
          <ListGrid lists={active} onToggle={toggle} empty="No active task lists right now." />
        </TabsContent>
        <TabsContent value="past" className="mt-4">
          <ListGrid lists={past} onToggle={toggle} empty="No past task lists." />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function ListGrid({ lists, onToggle, empty }: {
  lists: TaskList[]
  onToggle: (listId: number, taskId: number, completed: boolean) => void
  empty: string
}) {
  if (!lists.length) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed bg-background py-16 text-center">
        <ClipboardList className="size-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{empty}</p>
      </div>
    )
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {lists.map((l) => <TaskListCard key={l.id} list={l} onToggle={onToggle} />)}
    </div>
  )
}

function TaskListCard({ list, onToggle }: { list: TaskList; onToggle: (listId: number, taskId: number, completed: boolean) => void }) {
  const done = list.tasks.filter((t) => t.status === "completed").length
  const pct = list.tasks.length ? Math.round((done / list.tasks.length) * 100) : 0
  const allDone = done === list.tasks.length

  return (
    <Card>
      <CardHeader>
        <CardTitle>{list.name}</CardTitle>
        <CardDescription className="flex items-center gap-1.5">
          <CalendarClock className="size-3.5" /> Due {fmtDate(list.end_at)}
        </CardDescription>
        <CardAction>
          {allDone ? (
            <span className="flex items-center gap-1 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="size-4" /> Done
            </span>
          ) : (
            <StatusBadge status={list.status === "closed" ? "incomplete" : "open"} />
          )}
        </CardAction>
        {list.description && <p className="text-sm text-muted-foreground">{list.description}</p>}
        <div className="flex items-center gap-2 pt-1">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs text-muted-foreground">{done}/{list.tasks.length}</span>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="divide-y rounded-lg border">
          {list.tasks.map((t) => {
            const checked = t.status === "completed"
            return (
              <li key={t.id}>
                <label className="flex cursor-pointer items-start gap-3 p-3 transition-colors hover:bg-muted/50">
                  <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(c) => onToggle(list.id, t.id, !!c)} />
                  <div className="min-w-0 flex-1">
                    <p className={cn("text-sm font-medium", checked && "text-muted-foreground line-through")}>{t.client_name}</p>
                    {detailText(t.details).length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {detailText(t.details).map((d) => (
                          <span key={d} className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{d}</span>
                        ))}
                      </div>
                    )}
                  </div>
                  {t.status === "incomplete" && <StatusBadge status="incomplete" />}
                </label>
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
