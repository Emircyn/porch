import Link from "next/link"
import { MenuIcon } from "lucide-react"

import { DemoLink } from "@/components/demo-link"
import { Logo } from "@/components/logo"
import { ModeToggle } from "@/components/mode-toggle"
import { Button } from "@/components/ui/button"
import { BrandIcon } from "@/lib/platforms"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"

export const repoUrl = "https://github.com/Emircyn/porch"

const nav = [
  { href: "/#editor", label: "Try it" },
  { href: "/#features", label: "Features" },
  { href: "/#themes", label: "Themes" },
  { href: "/#pricing", label: "Pricing" },
  { href: "/#faq", label: "FAQ" },
]

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b bg-background/70 backdrop-blur-lg">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-6 px-5 sm:px-8">
        <Link href="/" aria-label="Porch home" className="rounded-lg">
          <Logo />
        </Link>

        <nav aria-label="Main" className="hidden md:block">
          <ul className="flex items-center gap-1">
            {nav.map((item) => (
              <li key={item.href}>
                <Button variant="ghost" size="sm" asChild>
                  <Link href={item.href}>{item.label}</Link>
                </Button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          <Button variant="ghost" size="icon" asChild>
            <a href={repoUrl} target="_blank" rel="noopener" aria-label="Source code on GitHub (opens in a new tab)">
              <BrandIcon platform="github" className="size-4" />
            </a>
          </Button>
          <ModeToggle />
          {/* From lg up: between md and lg the nav leaves no room for it, and the row overflowed the screen. */}
          <Button variant="outline" asChild className="hidden lg:inline-flex">
            <DemoLink>Live demo</DemoLink>
          </Button>
          <Button variant="ghost" asChild className="hidden sm:inline-flex">
            <Link href="/login">Log in</Link>
          </Button>
          <Button asChild>
            <Link href="/signup">Get started</Link>
          </Button>
          <Sheet>
            <SheetTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="md:hidden"
                aria-label="Open menu"
              >
                <MenuIcon />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72">
              <SheetHeader>
                <SheetTitle>
                  <Logo />
                </SheetTitle>
              </SheetHeader>
              <nav aria-label="Mobile" className="px-4">
                <ul className="flex flex-col gap-1">
                  {[...nav, { href: "/demo", label: "Live demo" }, { href: "/login", label: "Log in" }].map((item) => (
                    <li key={item.href}>
                      {/* Close the menu on tap, so an in-page link scrolls into view instead of behind it. */}
                      <SheetClose asChild>
                        <Button
                          variant="ghost"
                          asChild
                          className="w-full justify-start text-base"
                        >
                          {item.href === "/demo" ? (
                            <DemoLink>{item.label}</DemoLink>
                          ) : (
                            <Link href={item.href}>{item.label}</Link>
                          )}
                        </Button>
                      </SheetClose>
                    </li>
                  ))}
                </ul>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  )
}
