import { redirect } from "next/navigation";

/** The dashboard is now the command center on the home screen; old links still work. */
export default function DashboardPage() {
  redirect("/");
}
