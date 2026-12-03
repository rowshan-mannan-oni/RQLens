import { redirect } from "next/navigation";

import { auth } from "@/auth";
import { AppHeader } from "@/components/shell/app-header";

export default async function ProjectsLayout({
  children,
}: LayoutProps<"/projects">) {
  const session = await auth();
  if (!session?.user?.email) redirect("/");
  return (
    <div data-shell className="flex min-h-full flex-col">
      <AppHeader email={session.user.email} name={session.user.name} />
      <div data-shell-main className="flex flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}
