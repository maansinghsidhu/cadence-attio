import {
  Badge,
  Banner,
  Button,
  DescriptionList,
  Divider,
  Extensions,
  Link,
  LoadingState,
  Section,
  showDialog,
  showToast,
  Stack,
  Table,
  Typography,
  useAsyncCache,
} from "attio/client";
import { Suspense, useState } from "react";
import UpdateForecastDialog from "../../../components/update-forecast-dialog";
import getDealInspection from "../../../utils/get-deal-inspection.server";
import triggerDealAiInspection from "../../../utils/trigger-deal-inspection.server";

function riskBadgeColor(level: string): "green" | "yellow" | "orange" | "red" {
  if (level === "critical") return "red";
  if (level === "high") return "orange";
  if (level === "medium") return "yellow";
  return "green";
}

function statusBadgeColor(status: string): "green" | "yellow" | "grey" {
  if (status === "verified") return "green";
  if (status === "partial") return "yellow";
  return "grey";
}

function DealInspectionTabBody({ recordId }: { recordId: string }) {
  const {
    values: { data },
  } = useAsyncCache({
    data: [getDealInspection, recordId],
  });

  const [runningAi, setRunningAi] = useState(false);
  const [liveBrief, setLiveBrief] = useState<{ summary: string; nextBestAction: string } | null>(
    data.aiBrief ? { summary: data.aiBrief.summary, nextBestAction: data.aiBrief.nextBestAction } : null
  );

  const { deal, methodology, criteria, portalUrl, notSynced, isDemoMode } = data;

  if (notSynced || !deal) {
    return (
      <Stack>
        <Banner size="large" title="Deal Not Yet Synced to Cadence" variant="neutral">
          {isDemoMode
            ? "Cadence is running in preview mode because no Workspace API Key is configured in App Settings yet. Connect your workspace in the Cadence Executive Portal and paste your API key into Settings."
            : "This Attio deal has not been synced to Cadence yet. Trigger a sync from the Cadence Executive Portal."}
        </Banner>
        <Link href={portalUrl}>Open Cadence Executive Portal</Link>
      </Stack>
    );
  }

  return (
    <Stack>
      <Section
        title={`Deal Inspection — ${deal.dealName}`}
        description={`${deal.companyName || "Active Deal"} · ${deal.stage} · ${deal.currency} ${deal.amount.toLocaleString()}`}
      >
        <Stack direction="row">
          <Badge color={riskBadgeColor(deal.riskLevel)}>
            Health {deal.healthScore}/100 ({deal.riskLevel.toUpperCase()})
          </Badge>
          <Badge color={deal.meddpiccScore >= 70 ? "green" : deal.meddpiccScore >= 45 ? "yellow" : "red"}>
            {methodology} {deal.meddpiccScore}%
          </Badge>
          <Badge color="blue">
            {(deal.managerCategory ?? deal.forecastCategory).replace("_", " ").toUpperCase()}
          </Badge>
          <Button
            label="Update Forecast"
            variant="primary"
            onClick={() => {
              void showDialog({
                title: `Update Forecast — ${deal.dealName}`,
                Dialog: ({ hideDialog }) => (
                  <UpdateForecastDialog
                    recordId={deal.attioDealId}
                    initialCategory={deal.forecastCategory}
                    initialNextStep={deal.nextStep}
                    hideDialog={hideDialog}
                  />
                ),
              });
            }}
          />
          <Button
            label={runningAi ? "Inspecting..." : "Run AI Inspection"}
            variant="secondary"
            disabled={runningAi}
            onClick={() => {
              setRunningAi(true);
              void triggerDealAiInspection(deal.attioDealId)
                .then(async (brief) => {
                  setLiveBrief(brief);
                  await showToast({
                    title: "Deal inspection updated",
                    text: brief.nextBestAction,
                    variant: "success",
                  });
                })
                .catch(async () => {
                  await showToast({
                    title: "Inspection failed",
                    text: "Could not reach Cadence inspection service.",
                    variant: "error",
                  });
                })
                .finally(() => setRunningAi(false));
            }}
          />
        </Stack>

        <DescriptionList>
          <DescriptionList.Item label="Weighted Value">
            {deal.currency} {deal.weightedAmount.toLocaleString()}
          </DescriptionList.Item>
          <DescriptionList.Item label="AI-Adjusted Value">
            {deal.currency} {deal.aiAdjustedAmount.toLocaleString()}
          </DescriptionList.Item>
          <DescriptionList.Item label="Close Date / Slips">
            {deal.closeDate} ({deal.slipCount}× slipped)
          </DescriptionList.Item>
          <DescriptionList.Item label="Days in Stage">
            {deal.daysInStage} days · {deal.contactCount} active stakeholder(s)
          </DescriptionList.Item>
          <DescriptionList.Item label="Next Step">
            {deal.nextStep || "No mutual next step recorded"}
          </DescriptionList.Item>
        </DescriptionList>
      </Section>

      {liveBrief && (
        <Banner
          size="large"
          title="Grounded Deal Inspector"
          variant={deal.riskScore >= 40 ? "warning" : "neutral"}
        >
          {liveBrief.summary} Next best action: {liveBrief.nextBestAction}
        </Banner>
      )}

      <Divider />

      <Section title={`Risk Signals (${deal.signals.length})`}>
        {deal.signals.length === 0 ? (
          <Typography.Body>No active hygiene or slippage risks detected on this deal.</Typography.Body>
        ) : (
          <Table>
            <Table.Header>
              <Table.HeaderCell>Signal</Table.HeaderCell>
              <Table.HeaderCell>Severity</Table.HeaderCell>
              <Table.HeaderCell>Recommended Action</Table.HeaderCell>
            </Table.Header>
            <Table.Body>
              {deal.signals.map((sig) => (
                <Table.Row key={sig.code}>
                  <Table.Cell>{sig.title}</Table.Cell>
                  <Table.Cell>
                    <Badge color={riskBadgeColor(sig.severity)}>{sig.severity.toUpperCase()}</Badge>
                  </Table.Cell>
                  <Table.Cell>{sig.recommendedAction}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        )}
      </Section>

      <Divider />

      <Section title={`${methodology} Qualification Scorecard`}>
        <Table>
          <Table.Header>
            <Table.HeaderCell>Criterion</Table.HeaderCell>
            <Table.HeaderCell>Status</Table.HeaderCell>
            <Table.HeaderCell>Documented Evidence</Table.HeaderCell>
          </Table.Header>
          <Table.Body>
            {criteria.map((c) => {
              const entry = deal.scorecard[c.key];
              const status = entry?.status ?? "missing";
              return (
                <Table.Row key={c.key}>
                  <Table.Cell>{c.label}</Table.Cell>
                  <Table.Cell>
                    <Badge color={statusBadgeColor(status)}>{status.toUpperCase()}</Badge>
                  </Table.Cell>
                  <Table.Cell>{entry?.evidence || c.prompt}</Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table>
      </Section>

      <Typography.Body>
        Need interactive waterfall charts or full MEDDPICC editing?{" "}
        <Link href={portalUrl}>Open Cadence Executive Portal</Link>
      </Typography.Body>
    </Stack>
  );
}

export default Extensions.defineExtension({
  type: "record-tab",
  id: "cadence-deal-inspection-tab",
  label: "Deal Inspection",
  objects: "deals",
  Tab: ({ recordId }) => (
    <Suspense fallback={<LoadingState />}>
      <DealInspectionTabBody recordId={recordId} />
    </Suspense>
  ),
});
