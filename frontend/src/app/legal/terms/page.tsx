import Link from "next/link";

export const metadata = { title: "Terms of service" };

export default function Terms() {
  return (
    <article className="prose-legal">
      <h1 className="text-3xl font-semibold tracking-tight">Terms of service</h1>
      <p className="mt-2 text-sm text-faint">Last updated: November 2026</p>

      <h2>1. What Clip Farm does</h2>
      <p>Clip Farm turns long videos you upload into shorter vertical clips. It uses automated transcription, AI moment detection, reframing and captioning. You review and edit the results before you publish anything.</p>

      <h2>2. Your content and your responsibility</h2>
      <ul>
        <li>Only upload videos you own, or that the rights holder has authorised you to edit and republish. Before every processing job you must confirm this, and we record the confirmation with a timestamp.</li>
        <li>Your rights cover everything in the video, including music, footage, images and appearances by other people.</li>
        <li>Making a clip with Clip Farm doesn&apos;t give you any copyright permission, and it doesn&apos;t make a use &ldquo;fair use&rdquo; or &ldquo;fair dealing&rdquo;. Whether a use is lawful depends on your situation and the law where you are.</li>
        <li>You keep ownership of your content. You give us a limited licence to store and process it only to provide the service to you.</li>
      </ul>

      <h2>3. Things you must not do</h2>
      <ul>
        <li>Use Clip Farm to get around download protections, DRM or the terms of YouTube or any other platform. Clip Farm never downloads from YouTube. A YouTube link only fetches public metadata.</li>
        <li>Remove or hide watermarks, credits or copyright notices from other people&apos;s work.</li>
        <li>Upload unlawful content, or content that infringes someone else&apos;s rights or privacy.</li>
        <li>Try to break, overload or reverse-engineer the service, or get around usage limits.</li>
      </ul>

      <h2>4. AI output</h2>
      <p>Transcripts, clip choices, titles, captions and scores are generated automatically and may contain mistakes. Engagement scores are editorial suggestions only, not predictions of views, reach or virality. Check everything before you publish.</p>

      <h2>5. Free plan and limits</h2>
      <p>The free plan includes a monthly allowance of processing minutes and clips. The current limits are shown in your dashboard and may change. We may suspend accounts that abuse the service.</p>

      <h2>6. Copyright complaints</h2>
      <p>If you think content processed with Clip Farm infringes your rights, use our <Link href="/legal/copyright">copyright complaint process</Link>. We remove infringing material and may close the accounts of repeat infringers.</p>

      <h2>7. Deletion</h2>
      <p>You can delete any project, or your whole account, at any time from the app. Source videos are deleted automatically after the retention period unless you turn that off.</p>

      <h2>8. Disclaimer</h2>
      <p>The service is provided &ldquo;as is&rdquo;, without warranties. To the extent the law allows, we&apos;re not liable for indirect losses, or for how you use the clips you create.</p>

      <h2>9. Contact</h2>
      <p>Questions about these terms? <Link href="/contact">Contact us</Link>.</p>
    </article>
  );
}
