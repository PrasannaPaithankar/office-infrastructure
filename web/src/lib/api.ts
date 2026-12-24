export class ApiError extends Error {
  status: number
  details?: string[]
  constructor(message: string, status: number, details?: string[]) {
    super(message)
    this.status = status
    this.details = details
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData
  const res = await fetch(`/api${url}`, {
    method,
    credentials: "same-origin",
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.error || res.statusText, res.status, data.details)
  return data as T
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body?: unknown) => request<T>("POST", url, body),
  put: <T>(url: string, body?: unknown) => request<T>("PUT", url, body),
  patch: <T>(url: string, body?: unknown) => request<T>("PATCH", url, body),
  del: <T>(url: string) => request<T>("DELETE", url),
}

export type Operator = { id: number; name: string; username: string; email: string | null; phone: string | null; active: number; open_tasks: number; clients: number }
export type OperatorUser = { id: number; name: string; username: string; email: string | null }

export type RequestType = { id: number; name: string; clients: number; schedules: number }

export type ClientRequest = {
  request_id: number
  name: string
  override_operator_id: number | null
  operator_id: number
  operator_name: string
}

export type Client = {
  id: number
  name: string
  gstin: string
  email: string
  phone: string
  operator_id: number
  operator_name: string
  notes: string
  details: Record<string, string>
  active: number
  open_tasks: number
  requests: ClientRequest[]
}

export type ClientDetail = Client & {
  history: { id: number; status: TaskStatus; completed_at: string | null; task_name: string; end_at: string; operator_name: string }[]
}

export type Repeat = "none" | "daily" | "weekly" | "monthly" | "quarterly" | "yearly"
export const REPEAT_LABELS: Record<Repeat, string> = {
  none: "Does not repeat",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
}

export type Stats = {
  assigned: number
  completed: number
  on_time: number
  late: number
  open: number
  incomplete: number
  avg_hours: number | null
}
export type Analytics = {
  totals: Stats
  operators: (Stats & { id: number; name: string; username: string; active: number; clients: number })[]
  requests: (Stats & { name: string })[]
  weeks: (Stats & { week: string })[]
  gst: GstSummary
}

export type GstPeriod = { key: string; month: string; label: string; fy: string; fy_label: string }
export type GstCounts = { clients: number; filed: number; not_filed: number; not_checked: number }
export type GstSummary = { period: GstPeriod; totals: GstCounts; operators: Record<string, GstCounts>; last_checked: string | null }

/** Last `n` return periods (`YYYY-MM`), newest first, starting with last month. */
export function recentPeriods(n = 12) {
  const d = new Date()
  d.setDate(1)
  return Array.from({ length: n }, () => {
    d.setMonth(d.getMonth() - 1)
    return { value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }) }
  })
}

export type EventStatus = "scheduled" | "active" | "closed"
export type TaskStatus = "pending" | "open" | "completed" | "incomplete"

export type EventSummary = {
  id: number
  name: string
  description: string
  start_at: string
  end_at: string
  status: EventStatus
  request_id: number | null
  request_name: string | null
  repeat: Repeat
  dispatched_at: string | null
  closed_at: string | null
  total: number
  open: number
  completed: number
  incomplete: number
  operators: number
}

export type EventTask = {
  id: number
  client_name: string
  operator_name: string
  operator_username: string
  details: Record<string, string>
  status: TaskStatus
  completed_at: string | null
}

export type EventDetail = EventSummary & { tasks: EventTask[] }

export type TaskList = {
  id: number
  name: string
  description: string
  start_at: string
  end_at: string
  status: EventStatus
  tasks: { id: number; client_name: string; details: Record<string, string>; status: TaskStatus; completed_at: string | null }[]
}

export type SyncStatus = { mode: "main" | "replica"; enabled: boolean; remote: string | null; last_sync_at: string | null; pending: number }
export type SyncResult = { sent: number; received: number; updated_remote: number; updated_local: number; skipped: string[] }

export type Notification = {
  id: number
  kind: "assigned" | "reminder" | "report"
  title: string
  body: string
  created_at: string
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })

/** ISO -> value for <input type="datetime-local"> in local time */
export const toLocalInput = (iso: string) => {
  const d = new Date(iso)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export const detailText = (details: Record<string, string>) =>
  Object.entries(details).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`)
