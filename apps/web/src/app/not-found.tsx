import { auth } from "@/auth";
import { AppHeader } from "@/components/shell/app-header";
import { NotFoundPanel } from "@/components/shell/status-panel";

// Unknown addresses outside /projects: show the header too when signed in.
export default async function NotFound() {
  const session = await auth();
  return (
    <div className="flex min-h-full flex-1 flex-col">
      {session?.user?.email && (
        <AppHeader email={session.user.email} name={session.user.name} />
      )}
      <NotFoundPanel />
    </div>
  );
}
