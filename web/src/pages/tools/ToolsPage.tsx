import { Suspense } from "react"
import { Link, Navigate, useParams } from "react-router-dom"
import { ArrowLeft, ArrowRight, Boxes, LogOut } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { OperatorLogin, useOperatorSession } from "@/pages/operator/session"
import { tools } from "@/tools/registry"

export default function ToolsPage() {
  const { operator, login, logout, loading } = useOperatorSession()
  if (loading) return null
  if (!operator) return <OperatorLogin onLogin={login} />

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tools</h1>
          <p className="text-sm text-muted-foreground">Utilities to help with your daily work.</p>
        </div>
        <Button variant="outline" onClick={logout}>
          <LogOut /> Sign out
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map(({ id, name, description, icon: Icon, status }) => (
          <Link key={id} to={`/tools/${id}`} className="group">
            <Card className="h-full transition-shadow group-hover:shadow-md">
              <CardHeader>
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="size-5" />
                  </div>
                  {status === "beta" && <Badge variant="secondary">Beta</Badge>}
                </div>
                <CardTitle className="flex items-center gap-1">
                  {name}
                  <ArrowRight className="size-4 opacity-0 transition-opacity group-hover:opacity-100" />
                </CardTitle>
                <CardDescription>{description}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}

        <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Boxes className="size-5" />
          </div>
          <p className="font-medium">More tools coming soon</p>
          <p className="text-sm text-muted-foreground">New utilities will appear here as they are released.</p>
        </div>
      </div>
    </div>
  )
}

export function ToolRoute() {
  const { toolId } = useParams()
  const { operator, login, loading } = useOperatorSession()
  const tool = tools.find((t) => t.id === toolId)
  if (!tool) return <Navigate to="/tools" replace />
  if (loading) return null
  if (!operator) return <OperatorLogin onLogin={login} />
  const Tool = tool.component

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" render={<Link to="/tools" />}>
        <ArrowLeft /> All tools
      </Button>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading…</p>}>
        <Tool />
      </Suspense>
    </div>
  )
}
