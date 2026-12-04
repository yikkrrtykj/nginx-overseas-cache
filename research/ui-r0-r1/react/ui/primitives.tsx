// Button, Card and Badge follow the shadcn/ui new-york-v4 registry at
// a3ba5d44947e53034ac124f728e20b3b5b20e53f (MIT). Styles use the research tokens.
import type { ComponentProps, ReactNode } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import type { Status } from "../../shared/demo";

const buttonVariants = cva("button", {
  variants: { variant: { default: "button-primary", outline: "button-outline", ghost: "button-ghost" } },
  defaultVariants: { variant: "default" },
});
export function Button({ variant, className, asChild, ...props }: ComponentProps<"button"> & {
  variant?: "default" | "outline" | "ghost"; asChild?: boolean;
}) {
  const Comp = asChild ? Slot : "button";
  return <Comp data-slot="button" className={buttonVariants({ variant, className })} {...props} />;
}
export function Card({ className = "", ...props }: ComponentProps<"section">) {
  return <section data-slot="card" className={"card " + className} {...props} />;
}
export function CardHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <header className="card-head" data-slot="card-header">
    <div><h2 data-slot="card-title">{title}</h2>{description && <p data-slot="card-description">{description}</p>}</div>
    <div className="section-actions">{action}</div>
  </header>;
}
export function Badge({ status }: { status: Status }) {
  return <span data-slot="badge" className="badge" data-tone={status.tone}>{status.label}</span>;
}

