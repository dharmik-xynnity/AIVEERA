import { useTr } from "#tr";
import { Tabs } from "@/components/ui";

export function SettingsTabs({ active }: { active: string }) {
  const tr = useTr();
  return (
    <Tabs
      active={active}
      tabs={[
        { key: "profile", label: tr("Organization profile"), href: "/app/settings" },
        { key: "branding", label: tr("Branding & domain"), href: "/app/settings/branding" },
        { key: "notifications", label: tr("Notifications"), href: "/app/settings/notifications" },
        { key: "approvals", label: tr("Approvals"), href: "/app/settings/approvals" },
        { key: "signatories", label: tr("Signatories"), href: "/app/settings/signatories" },
        { key: "integrations", label: tr("Integrations"), href: "/app/settings/integrations" },
        { key: "billing", label: tr("Plan & billing"), href: "/app/settings/billing" },
        { key: "transactions", label: tr("Transactions"), href: "/app/settings/transactions" },
      ]}
    />
  );
}
