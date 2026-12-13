import { Suspense } from "react";
import { NewProject } from "@/components/new-project";

/** Stream clipper: the new-project flow preset for gaming streams (facecam on top, gameplay below). */
export default function Page() {
  return (
    <Suspense>
      <NewProject initialType="stream" />
    </Suspense>
  );
}
