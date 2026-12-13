import { Button, Logo } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-5 text-center">
      <Logo />
      <h1 className="mt-4 text-2xl font-semibold">Page not found</h1>
      <p className="text-muted">That page doesn&apos;t exist, or you don&apos;t have access to it.</p>
      <Button href="/" variant="secondary">Back home</Button>
    </div>
  );
}
