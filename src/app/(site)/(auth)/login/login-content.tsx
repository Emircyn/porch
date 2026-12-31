"use client"

import { useSearchParams } from "next/navigation"

import { FieldSeparator } from "@/components/ui/field"

import { GitHubButton } from "../github-button"
import { LoginForm } from "./login-form"

const linkErrors: Record<string, string> = {
  oauth: "GitHub sign-in isn't available right now. Use your e-mail instead.",
  email: "An account with your GitHub e-mail already exists. Log in with its password.",
  demo: "The demo account is taking a break. Try again in a minute, or sign up for your own page.",
}

export function LoginContent({ github, next, error }: { github: boolean; next?: string; error?: string }) {
  const errorMessage = error ? linkErrors[error] : undefined
  return (
    <>
      {errorMessage ? (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
          {errorMessage}
        </p>
      ) : null}
      {github ? (
        <>
          <GitHubButton next={next} />
          <FieldSeparator>or</FieldSeparator>
        </>
      ) : null}
      <LoginForm next={next} />
    </>
  )
}

/** Reads ?next= and ?error= in the browser, so the login page itself can be static. */
export function LoginWithParams({ github }: { github: boolean }) {
  const params = useSearchParams()
  return <LoginContent github={github} next={params.get("next") ?? undefined} error={params.get("error") ?? undefined} />
}
