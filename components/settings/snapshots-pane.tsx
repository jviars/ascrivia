"use client"

import { Switch } from "@/components/ui/switch"
import { NumberField, SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import type { ProjectSettings } from "@/lib/project-types"

type SnapshotSettings = ProjectSettings["snapshotSettings"]

interface SnapshotsPaneProps {
  settings: SnapshotSettings
  onChange: (patch: Partial<SnapshotSettings>) => void
}

export function SnapshotsPane({ settings, onChange }: SnapshotsPaneProps) {
  const off = !settings.enabled
  const offReason = "Turn on Keep snapshots to use this."

  return (
    <div className="space-y-8">
      <SettingsSection title="Snapshots">
        <SettingRow
          label="Keep snapshots"
          description="Saves earlier versions of each document that you can compare and restore from the Inspector."
          htmlFor="setting-snapshots-enabled"
        >
          <Switch
            id="setting-snapshots-enabled"
            checked={settings.enabled}
            onCheckedChange={(enabled) => onChange({ enabled })}
          />
        </SettingRow>
        <SettingRow
          label="Snapshots kept per document"
          description={off ? offReason : "Past this many, a document keeps the last snapshot of each day, for a year."}
          htmlFor="setting-snapshots-max"
          disabled={off}
        >
          <NumberField
            id="setting-snapshots-max"
            value={settings.maxSnapshotsPerDocument}
            min={10}
            max={500}
            unit="snapshots"
            disabled={off}
            onCommit={(maxSnapshotsPerDocument) => onChange({ maxSnapshotsPerDocument })}
          />
        </SettingRow>
      </SettingsSection>

      <SettingsSection
        title="Take a snapshot automatically"
        description={off ? offReason : "You can always take one yourself from the Inspector."}
      >
        <SettingRow label="When you save" description="When you press Save, for each document that changed since its last snapshot." htmlFor="setting-snapshots-save" disabled={off}>
          <Switch
            id="setting-snapshots-save"
            checked={settings.autoOnManualSave}
            disabled={off}
            onCheckedChange={(autoOnManualSave) => onChange({ autoOnManualSave })}
          />
        </SettingRow>
        <SettingRow
          label="While you write"
          description="On a timer, for each document that changed since its last snapshot."
          htmlFor="setting-snapshots-interval"
          disabled={off}
        >
          <Switch
            id="setting-snapshots-interval"
            checked={settings.autoOnInterval}
            disabled={off}
            onCheckedChange={(autoOnInterval) => onChange({ autoOnInterval })}
          />
        </SettingRow>
        {settings.autoOnInterval ? (
          <SettingRow label="Every" htmlFor="setting-snapshots-minutes" disabled={off} className="is-nested">
            <NumberField
              id="setting-snapshots-minutes"
              value={settings.intervalMinutes}
              min={1}
              max={240}
              unit="minutes"
              disabled={off}
              onCommit={(intervalMinutes) => onChange({ intervalMinutes })}
            />
          </SettingRow>
        ) : null}
        <SettingRow
          label="Before restoring"
          description="Keeps a copy of the current text before a snapshot replaces it."
          htmlFor="setting-snapshots-restore"
          disabled={off}
        >
          <Switch
            id="setting-snapshots-restore"
            checked={settings.autoBeforeRestore}
            disabled={off}
            onCheckedChange={(autoBeforeRestore) => onChange({ autoBeforeRestore })}
          />
        </SettingRow>
      </SettingsSection>
    </div>
  )
}
