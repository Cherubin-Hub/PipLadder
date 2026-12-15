import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoginForm } from "@/components/LoginForm";
import { authEnabled } from "@/lib/supabase/config";

export const metadata = { title: "Sign in: Pip Ladder" };
export const dynamic = "force-dynamic";

export default function LoginPage() {
  if (!authEnabled()) redirect("/");
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <Suspense>
        <LoginForm />
      </Suspense>
    </div>
  );
}
