import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Building2, Download, Eye, Pencil, Plus, Search, Tags, Trash2, Upload } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, ApiError, type Client, type Operator, type RequestType } from "@/lib/api"
import ClientDetailDialog from "./ClientDetailDialog"
import ClientFormDialog from "./ClientFormDialog"

const TEMPLATE = "Client Name,GSTIN,Email,Phone,Operator,Requests,Notes\nAcme Corp,27AAACR5055K1Z7,accounts@acme.com,+91 98765 43210,jdoe,Tax 1; Registration 2,Prefers email\n"
const ALL = "all"

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv" }))
  Object.assign(document.createElement("a"), { href: url, download: "clients-template.csv" }).click()
  URL.revokeObjectURL(url)
}

export default function ClientsPanel() {
  const [clients, setClients] = useState<Client[]>([])
  const [operators, setOperators] = useState<Operator[]>([])
  const [requests, setRequests] = useState<RequestType[]>([])
  const [query, setQuery] = useState("")
  const [requestFilter, setRequestFilter] = useState(ALL)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Client | null>(null)
  const [viewing, setViewing] = useState<number | null>(null)
  const [manageOpen, setManageOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const loadRequests = useCallback(() => api.get<RequestType[]>("/admin/requests").then(setRequests).catch(() => {}), [])
  const load = useCallback(() => {
    api.get<Client[]>("/admin/clients").then(setClients).catch((e) => toast.error(e.message))
    api.get<Operator[]>("/admin/operators").then(setOperators).catch(() => {})
    loadRequests()
  }, [loadRequests])
  useEffect(load, [load])

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return clients.filter(
      (c) =>
        (!q || [c.name, c.gstin, c.email, c.phone, c.operator_name].some((v) => v?.toLowerCase().includes(q))) &&
        (requestFilter === ALL || c.requests.some((r) => String(r.request_id) === requestFilter)),
    )
  }, [clients, query, requestFilter])

  const openForm = (c: Client | null) => {
    setEditing(c)
    setFormOpen(true)
  }

  const remove = async (c: Client) => {
    if (!confirm(`Delete ${c.name}? Past task history is kept.`)) return
    await api.del(`/admin/clients/${c.id}`).catch((e) => toast.error(e.message))
    load()
  }

  const importFile = async (file?: File) => {
    if (!file) return
    const fd = new FormData()
    fd.append("file", file)
    try {
      const r = await api.post<{ imported: number }>("/admin/clients/import", fd)
      toast.success(`Imported ${r.imported} client(s)`)
      load()
    } catch (err) {
      const e = err as ApiError
      toast.error(e.message, { description: e.details?.slice(0, 5).join("\n") })
    }
    if (fileRef.current) fileRef.current.value = ""
  }

  const filterItems = [{ value: ALL, label: "All requests" }, ...requests.map((r) => ({ value: String(r.id), label: r.name }))]

  return (
    <Card className="gap-0 py-0">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div>
          <h2 className="font-semibold">Clients</h2>
          <p className="text-sm text-muted-foreground">{clients.length} clients · {requests.length} request types</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setManageOpen(true)}>
            <Tags /> Requests
          </Button>
          <input ref={fileRef} type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => importFile(e.target.files?.[0])} />
          <Button variant="outline" title="CSV/XLSX: Client Name, GSTIN, Email, Phone, Operator, Requests, Notes" onClick={() => fileRef.current?.click()}>
            <Upload /> Import
          </Button>
          <Button onClick={() => openForm(null)}>
            <Plus /> Add client
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <div className="relative min-w-48 flex-1">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search client, GSTIN, email, phone or operator" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Select value={requestFilter} onValueChange={(v) => setRequestFilter((v as string) ?? ALL)} items={filterItems}>
          <SelectTrigger className="w-full sm:w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {filterItems.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button variant="link" size="sm" onClick={downloadTemplate}>
          <Download /> Import template
        </Button>
      </div>

      {clients.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <Building2 className="size-8 text-muted-foreground" />
          <p className="font-medium">No clients yet</p>
          <p className="text-sm text-muted-foreground">Add clients one by one, or import a CSV/Excel with Client Name, Operator and Requests.</p>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Client</TableHead>
              <TableHead className="hidden md:table-cell">Operator</TableHead>
              <TableHead>Requests</TableHead>
              <TableHead className="hidden sm:table-cell">Open</TableHead>
              <TableHead className="pr-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((c) => (
              <TableRow key={c.id} className={c.active ? "" : "opacity-60"}>
                <TableCell className="max-w-40 pl-4 sm:max-w-56">
                  <button className="truncate text-left font-medium hover:underline" onClick={() => setViewing(c.id)}>{c.name}</button>
                  {c.gstin && <p className="truncate font-mono text-xs text-muted-foreground">{c.gstin}</p>}
                  {(c.email || c.phone) && (
                    <p className="truncate text-xs text-muted-foreground">{[c.email, c.phone].filter(Boolean).join(" · ")}</p>
                  )}
                  {c.notes && <p className="truncate text-xs text-muted-foreground">{c.notes}</p>}
                  <p className="truncate text-xs text-muted-foreground md:hidden">Operator: {c.operator_name}</p>
                </TableCell>
                <TableCell className="hidden text-sm md:table-cell">{c.operator_name}</TableCell>
                <TableCell className="min-w-24 max-w-80 whitespace-normal">
                  <div className="flex flex-wrap gap-1">
                    {c.requests.map((r) => (
                      <Badge
                        key={r.request_id}
                        variant={r.override_operator_id ? "outline" : "secondary"}
                        title={r.override_operator_id ? `Handled by ${r.operator_name}` : undefined}
                      >
                        {r.name}
                        {r.override_operator_id && <span className="text-muted-foreground">· {r.operator_name.split(" ")[0]}</span>}
                      </Badge>
                    ))}
                    {c.requests.length === 0 && <span className="text-xs text-muted-foreground">—</span>}
                  </div>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{c.open_tasks}</TableCell>
                <TableCell className="pr-4 text-right whitespace-nowrap">
                  <Button variant="ghost" size="icon" title="View" className="hidden sm:inline-flex" onClick={() => setViewing(c.id)}><Eye /></Button>
                  <Button variant="ghost" size="icon" title="Edit" onClick={() => openForm(c)}><Pencil /></Button>
                  <Button variant="ghost" size="icon" title="Delete" className="text-destructive hover:text-destructive" onClick={() => remove(c)}>
                    <Trash2 />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">No clients match the filter.</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      )}

      <ClientFormDialog
        open={formOpen}
        client={editing}
        operators={operators}
        requests={requests}
        onOpenChange={setFormOpen}
        onSaved={load}
        onRequestsChanged={loadRequests}
      />
      <ClientDetailDialog
        clientId={formOpen ? null : viewing}
        operators={operators}
        onClose={() => setViewing(null)}
        onEdit={(c) => openForm(c)}
        onChanged={load}
      />
      <RequestsDialog open={manageOpen} requests={requests} onOpenChange={setManageOpen} onChanged={load} />
    </Card>
  )
}

function RequestsDialog({ open, requests, onOpenChange, onChanged }: {
  open: boolean
  requests: RequestType[]
  onOpenChange: (o: boolean) => void
  onChanged: () => void
}) {
  const [name, setName] = useState("")

  const call = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      onChanged()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    if (name.trim()) call(() => api.post("/admin/requests", { name })).then(() => setName(""))
  }

  const rename = (r: RequestType) => {
    const next = prompt("Rename request", r.name)?.trim()
    if (next && next !== r.name) call(() => api.put(`/admin/requests/${r.id}`, { name: next }))
  }

  const remove = (r: RequestType) => {
    if (confirm(`Delete "${r.name}"? It will be removed from ${r.clients} client(s).`)) call(() => api.del(`/admin/requests/${r.id}`))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Requests</DialogTitle>
          <DialogDescription>Request types clients can need, e.g. Tax 1 or Registration 2. Tasks are scheduled per request.</DialogDescription>
        </DialogHeader>
        <form onSubmit={add} className="flex gap-2">
          <Input placeholder="New request name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}><Plus /> Add</Button>
        </form>
        <div className="max-h-80 overflow-auto rounded-lg border">
          {requests.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">No requests yet.</p>}
          {requests.map((r) => (
            <div key={r.id} className="flex items-center justify-between border-b px-3 py-2 last:border-b-0">
              <div>
                <p className="text-sm font-medium">{r.name}</p>
                <p className="text-xs text-muted-foreground">
                  {r.clients} client{r.clients === 1 ? "" : "s"}
                  {r.schedules > 0 && ` · ${r.schedules} upcoming/active task${r.schedules === 1 ? "" : "s"}`}
                </p>
              </div>
              <div>
                <Button variant="ghost" size="icon" title="Rename" onClick={() => rename(r)}><Pencil /></Button>
                <Button variant="ghost" size="icon" title="Delete" className="text-destructive hover:text-destructive" onClick={() => remove(r)}>
                  <Trash2 />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
