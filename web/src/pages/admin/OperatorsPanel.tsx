import { useCallback, useEffect, useRef, useState } from "react"
import { Pencil, Trash2, Upload, UserPlus, Users } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type Operator } from "@/lib/api"

const EMPTY = { name: "", username: "", email: "", phone: "", password: "", active: true }

export default function OperatorsPanel() {
  const [ops, setOps] = useState<Operator[]>([])
  const [editing, setEditing] = useState<Operator | null>(null)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const fileRef = useRef<HTMLInputElement>(null)

  const load = useCallback(() => {
    api.get<Operator[]>("/admin/operators").then(setOps).catch((e) => toast.error(e.message))
  }, [])
  useEffect(load, [load])

  const openForm = (op: Operator | null) => {
    setEditing(op)
    setForm(op ? { name: op.name, username: op.username, email: op.email ?? "", phone: op.phone ?? "", password: "", active: !!op.active } : EMPTY)
    setOpen(true)
  }

  const set = (k: "name" | "username" | "email" | "phone" | "password") => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      if (editing) await api.put(`/admin/operators/${editing.id}`, form)
      else await api.post("/admin/operators", form)
      toast.success("Operator saved")
      setOpen(false)
      load()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const remove = async (op: Operator) => {
    if (!confirm(`Remove ${op.name}?`)) return
    try {
      await api.del(`/admin/operators/${op.id}`)
      load()
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  const importFile = async (file?: File) => {
    if (!file) return
    const fd = new FormData()
    fd.append("file", file)
    try {
      const r = await api.post<{ imported: number; errors: string[] }>("/admin/operators/import", fd)
      toast.success(`Imported ${r.imported} operator(s)`)
      if (r.errors.length) toast.warning(`${r.errors.length} row(s) skipped`, { description: r.errors.slice(0, 5).join("\n") })
      load()
    } catch (err) {
      toast.error((err as Error).message)
    }
    if (fileRef.current) fileRef.current.value = ""
  }

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div>
          <h2 className="font-semibold">Operators</h2>
          <p className="text-sm text-muted-foreground">Operators sign in on the Operator tab to work on their tasks.</p>
        </div>
        <div className="flex gap-2">
          <input ref={fileRef} type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => importFile(e.target.files?.[0])} />
          <Button variant="outline" title="CSV/XLSX with name, username, password, email, phone columns" onClick={() => fileRef.current?.click()}>
            <Upload /> Import
          </Button>
          <Button onClick={() => openForm(null)}>
            <UserPlus /> Add operator
          </Button>
        </div>
      </div>

      {ops.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <Users className="size-8 text-muted-foreground" />
          <p className="font-medium">No operators yet</p>
          <p className="text-sm text-muted-foreground">Add operators, or import a CSV/Excel with name, username, password, email and phone columns.</p>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Name</TableHead>
              <TableHead className="hidden md:table-cell">Username</TableHead>
              <TableHead className="hidden lg:table-cell">Email</TableHead>
              <TableHead className="hidden lg:table-cell">Phone</TableHead>
              <TableHead className="hidden sm:table-cell">Clients</TableHead>
              <TableHead className="hidden sm:table-cell">Open tasks</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="pr-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ops.map((op) => (
              <TableRow key={op.id}>
                <TableCell className="pl-4">
                  <p className="font-medium">{op.name}</p>
                  <p className="font-mono text-xs text-muted-foreground md:hidden">{op.username}</p>
                  {(op.email || op.phone) && (
                    <p className="text-xs text-muted-foreground lg:hidden">{[op.email, op.phone].filter(Boolean).join(" · ")}</p>
                  )}
                </TableCell>
                <TableCell className="hidden font-mono text-xs md:table-cell">{op.username}</TableCell>
                <TableCell className="hidden text-muted-foreground lg:table-cell">{op.email || "—"}</TableCell>
                <TableCell className="hidden text-muted-foreground lg:table-cell">{op.phone || "—"}</TableCell>
                <TableCell className="hidden sm:table-cell">{op.clients}</TableCell>
                <TableCell className="hidden sm:table-cell">{op.open_tasks}</TableCell>
                <TableCell>
                  <Badge variant={op.active ? "secondary" : "outline"}>{op.active ? "Active" : "Inactive"}</Badge>
                </TableCell>
                <TableCell className="pr-4 text-right">
                  <Button variant="ghost" size="icon" title="Edit" onClick={() => openForm(op)}><Pencil /></Button>
                  <Button variant="ghost" size="icon" title="Remove" className="text-destructive hover:text-destructive" onClick={() => remove(op)}>
                    <Trash2 />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit operator" : "Add operator"}</DialogTitle>
            <DialogDescription>Share the username and password with the operator so they can sign in.</DialogDescription>
          </DialogHeader>
          <form id="op-form" onSubmit={save} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="op-name">Full name</Label>
              <Input id="op-name" required value={form.name} onChange={set("name")} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="op-username">Username</Label>
                <Input id="op-username" required autoComplete="off" value={form.username} onChange={set("username")} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="op-password">{editing ? "New password" : "Password"}</Label>
                <Input
                  id="op-password"
                  type="password"
                  autoComplete="new-password"
                  required={!editing}
                  minLength={6}
                  placeholder={editing ? "Leave blank to keep" : "Min. 6 characters"}
                  value={form.password}
                  onChange={set("password")}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="op-email">Email <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="op-email" type="email" value={form.email} onChange={set("email")} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="op-phone">Phone <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="op-phone" type="tel" value={form.phone} onChange={set("phone")} />
              </div>
            </div>
            {editing && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                Active (can sign in and be assigned clients)
              </label>
            )}
          </form>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" form="op-form">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
