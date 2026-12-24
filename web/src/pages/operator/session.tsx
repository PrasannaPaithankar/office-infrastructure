import { UserRound } from "lucide-react"
import LoginCard from "@/components/LoginCard"
import { useSession } from "@/lib/session"

export function useOperatorSession() {
  const { operator, operatorLogin, operatorLogout } = useSession()
  return { operator, login: operatorLogin, logout: operatorLogout, loading: operator === undefined }
}

export function OperatorLogin({ onLogin }: { onLogin: (v: Record<string, string>) => Promise<void> }) {
  return (
    <LoginCard
      icon={UserRound}
      title="Operator sign in"
      description="Use the username and password provided by your admin."
      fields={[
        { name: "username", label: "Username", autoComplete: "username" },
        { name: "password", label: "Password", type: "password", autoComplete: "current-password" },
      ]}
      onSubmit={onLogin}
    />
  )
}
