import { Navigate, useParams } from "react-router-dom";
import { parseHandle } from "@/lib/profileRules";

/** Route target for @username mention links: /dashboard/u/:username -> the profile's canonical address. */
export default function UsernameRedirect() {
  const { username } = useParams<{ username: string }>();
  const parsed = parseHandle(username);
  return parsed?.username ? <Navigate to={`/dashboard/profile/@${parsed.username}`} replace /> : <Navigate to="/dashboard" replace />;
}
