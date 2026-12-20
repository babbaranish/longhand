export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-desk px-6 py-12 text-ink md:px-[12vw] md:py-[16vh] print:p-0">
      <div className="max-w-md">{children}</div>
    </main>
  );
}
