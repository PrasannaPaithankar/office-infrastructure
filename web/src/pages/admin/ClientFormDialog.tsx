import { useEffect, useState } from "react"
import { Check, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { api, type Client, type Operator, type RequestType } from "@/lib/api"

type Props = {
  open: boolean
  client: Client | null
  operators: Operator[]
  requests: RequestType[]
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  onRequestsChanged: () => void
}

export default function ClientFormDialog({ open, client, operators, requests, onOpenChange, onSaved, onRequestsChanged }: Props) {
  const [form, setForm] = useState({ name: "", gstin: "", email: "", phone: "", operator_id: "", notes: "", active: true })
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [newRequest, setNewRequest] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(
      client
        ? { name: client.name, gstin: client.gstin, email: client.email ?? "", phone: client.phone ?? "", operator_id: String(client.operator_id), notes: client.notes, active: !!client.active }
        : { name: "", gstin: "", email: "", phone: "", operator_id: "", notes: "", active: true },
    )
    setSelected(new Set(client?.requests.map((r) => r.request_id) ?? []))
    setNewRequest("")
  }, [open, client])

  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const addRequest = async () => {
    const name = newRequest.trim()
    if (!name) return
    try {
      const r = await api.post<{ id: number }>("/admin/requests", { name })
      setSelected((s) => new Set(s).add(r.id))
      setNewRequest("")
      onRequestsChanged()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.operator_id) return toast.error("Please choose an operator")
    setSaving(true)
    try {
      const body = { ...form, operator_id: Number(form.operator_id), requests: [...selected] }
      const r = client ? await api.put<{ moved: number }>(`/admin/clients/${client.id}`, body) : await api.post("/admin/clients", body)
      const moved = (r as { moved?: number }).moved
      toast.success("Client saved", moved ? { description: `${moved} open task(s) moved to the new operator` } : undefined)
      onSaved()
      onOpenChange(false)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const activeOps = operators.filter((o) => o.active || String(o.id) === form.operator_id)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{client ? "Edit client" : "Add client"}</DialogTitle>
          <DialogDescription>Pick the requests this client needs. Each request can be reassigned to another operator from the client view.</DialogDescription>
        </DialogHeader>
        <form id="client-form" onSubmit={save} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cl-name">Client name</Label>
              <Input id="cl-name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Operator</Label>
              <Select
                value={form.operator_id || null}
                onValueChange={(v) => v && setForm({ ...form, operator_id: v as string })}
                items={activeOps.map((o) => ({ value: String(o.id), label: o.name }))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Choose operator" />
                </SelectTrigger>
                <SelectContent>
                  {activeOps.map((o) => <SelectItem key={o.id} value={String(o.id)}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="cl-gstin">GSTIN <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input
              id="cl-gstin"
              className="font-mono uppercase"
              maxLength={15}
              placeholder="e.g. 27AAACR5055K1Z7"
              pattern="[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z][1-9A-Za-z][Zz1-9A-Ja-j][0-9A-Za-z]"
              title="15-character GSTIN"
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase().trim() })}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="cl-email">Email</Label>
              <Input
                id="cl-email"
                placeholder="accounts@client.com"
                title="One or more emails, separated by commas"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cl-phone">Phone</Label>
              <Input id="cl-phone" type="tel" placeholder="+91 98765 43210" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Requests</Label>
            <div className="flex flex-wrap gap-1.5">
              {requests.map((r) => {
                const on = selected.has(r.id)
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => toggle(r.id)}
                    className={cn(
                      "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors",
                      on ? "border-primary bg-primary text-primary-foreground" : "bg-background text-muted-foreground hover:bg-muted",
                    )}
                  >
                    {on && <Check className="size-3" />}
                    {r.name}
                  </button>
                )
              })}
              {requests.length === 0 && <p className="text-xs text-muted-foreground">No requests yet. Add one below.</p>}
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="New request, e.g. Tax 1"
                value={newRequest}
                onChange={(e) => setNewRequest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    addRequest()
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addRequest} disabled={!newRequest.trim()}>
                <Plus /> Add
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="cl-notes">Notes</Label>
            <Textarea id="cl-notes" rows={2} value={form.notes} placeholder="Shown to the operator on each task" onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          {client && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
              Active (included in new task lists)
            </label>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="client-form" disabled={saving}>{saving ? "Saving…" : "Save client"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
