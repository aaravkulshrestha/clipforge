import Link from "next/link";

export const metadata = { title: "Privacy policy" };

export default function Privacy() {
  return (
    <article className="prose-legal">
      <h1 className="text-3xl font-semibold tracking-tight">Privacy policy</h1>
      <p className="mt-2 text-sm text-faint">Last updated: November 2026</p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Account data:</strong> your email, your name and a hashed password. If you use Google sign-in, also your Google account ID.</li>
        <li><strong>Content:</strong> videos and caption files you upload, the transcripts and clips we generate, and your edits.</li>
        <li><strong>Usage:</strong> processing minutes and clip counts per month, job history, and the time and IP address of each rights confirmation.</li>
      </ul>

      <h2>How we use it</h2>
      <p>Only to run the service: to sign you in, process your videos, enforce plan limits, respond to copyright complaints and keep the service secure. We don&apos;t sell your data, and we don&apos;t use your videos to train AI models.</p>

      <h2>AI processing</h2>
      <p>Transcription runs on our own servers using open-source Whisper models. To pick moments, the transcript text (not the video) may be sent to the language-model provider the operator has configured. If no provider is configured, a local scorer is used.</p>

      <h2>Retention and deletion</h2>
      <ul>
        <li>Source videos are deleted automatically after the retention window (72 hours by default). You can turn this off in Settings.</li>
        <li>Rendered clips and transcripts are kept until you delete the project.</li>
        <li>When you delete your account, all of your projects and files are removed immediately.</li>
      </ul>

      <h2>Security</h2>
      <p>Files are only reachable through authenticated requests checked against your account. Sessions use an httpOnly cookie, and passwords are hashed with bcrypt.</p>

      <h2>Cookies</h2>
      <p>We use one essential session cookie to keep you signed in, plus a short-lived cookie during Google sign-in. We don&apos;t use advertising or tracking cookies.</p>

      <h2>Your rights</h2>
      <p>You can access, correct, export or delete your data. Most of this you can do directly in the app; for anything else, <Link href="/contact">contact us</Link>.</p>
    </article>
  );
}
