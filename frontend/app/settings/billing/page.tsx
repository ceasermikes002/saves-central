import { Suspense } from "react";
import { Loader } from "@/components/ui/loader";
import { BillingSettingsView } from "../../components/billing-settings-view";

export default function BillingSettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="settings-workbench">
          <div className="settings-card">
            <div className="x-import-loading" role="status" aria-live="polite">
              <Loader
                variant="dots"
                size={18}
                speed={1}
                label="Loading billing settings…"
              />
              <span>Loading your plan and usage…</span>
            </div>
          </div>
        </div>
      }
    >
      <BillingSettingsView />
    </Suspense>
  );
}
