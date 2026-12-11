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
  showToast,
  Stack,
  Table,
  Typography,
  useAsyncCache,
} from "attio/client";
import { Suspense, useState } from "react";
import createWeeklySnapshot from "../../../utils/create-weekly-snapshot.server";
import getForecastOverview from "../../../utils/get-forecast-overview.server";

function formatMoney(amount: number, currency: string): string {
  return `${currency} ${Math.round(amount).toLocaleString()}`;
}

function ForecastCommandBody() {
  const {
    values: { data },
  } = useAsyncCache({
    data: [getForecastOverview],
  });

  const [snapshotting, setSnapshotting] = useState(false);
  const { rollup, waterfall, deals, executiveBrief, workspace, portalUrl } = data;
  const atRiskDeals = deals.filter((d) => d.riskLevel === "high" || d.riskLevel === "critical");

  return (
    <Stack>
      <Section
        title={`Forecast Command — ${rollup.period}`}
        description={`${workspace.name} · ${workspace.methodology} methodology · Plan: ${workspace.plan.toUpperCase()}`}
      >
        <Stack direction="row">
          <Button
            label={snapshotting ? "Capturing..." : "Capture Pipeline Snapshot"}
            variant="primary"
            disabled={snapshotting}
            onClick={() => {
              setSnapshotting(true);
              const label = `Attio Snapshot ${new Date().toISOString().slice(0, 10)}`;
              void createWeeklySnapshot(label)
                .then(async () => {
                  await showToast({
                    title: "Snapshot captured",
                    text: `Saved "${label}" for waterfall tracking.`,
                    variant: "success",
                  });
                })
                .catch(async () => {
                  await showToast({
                    title: "Snapshot failed",
                    text: "Check your Cadence plan limits or workspace connection.",
                    variant: "error",
                  });
                })
                .finally(() => setSnapshotting(false));
            }}
          />
          <Link href={portalUrl}>Open Full Waterfall & Quota Portal</Link>
        </Stack>

        <Banner
          size="large"
          title={executiveBrief.headline}
          variant={rollup.atRiskDealCount > 0 ? "warning" : "neutral"}
        >
          {executiveBrief.commitVerdict}
        </Banner>

        <DescriptionList>
          <DescriptionList.Item label="Period Quota">
            {formatMoney(rollup.totalQuota, rollup.currency)}
          </DescriptionList.Item>
          <DescriptionList.Item label="Closed Won">
            {formatMoney(rollup.closedWon, rollup.currency)} ({rollup.attainmentPct}%)
          </DescriptionList.Item>
          <DescriptionList.Item label="Manager Commit">
            {formatMoney(rollup.managerCommit, rollup.currency)} ({rollup.projectedAttainmentPct}%)
          </DescriptionList.Item>
          <DescriptionList.Item label="Weighted Pipeline">
            {formatMoney(rollup.weightedPipeline, rollup.currency)}
          </DescriptionList.Item>
          <DescriptionList.Item label="AI Risk-Adjusted Forecast">
            {formatMoney(rollup.aiAdjustedForecast, rollup.currency)}
          </DescriptionList.Item>
          <DescriptionList.Item label="Coverage Ratio">
            {rollup.coverageRatio}× remaining quota · {rollup.atRiskDealCount} at-risk deal(s)
          </DescriptionList.Item>
        </DescriptionList>
      </Section>

      {waterfall && (
        <>
          <Divider />
          <Section
            title="Pipeline Waterfall Bridge"
            description={`Movement since ${waterfall.baselineLabel}`}
          >
            <DescriptionList>
              <DescriptionList.Item label="Starting Pipeline">
                {formatMoney(waterfall.startingPipeline, rollup.currency)}
              </DescriptionList.Item>
              <DescriptionList.Item label="New + Expanded + Pulled In">
                +{formatMoney(waterfall.newPipeline + waterfall.expanded + waterfall.pulledIn, rollup.currency)}
              </DescriptionList.Item>
              <DescriptionList.Item label="Pushed Out + Contracted">
                -{formatMoney(waterfall.pushedOut + waterfall.contracted, rollup.currency)}
              </DescriptionList.Item>
              <DescriptionList.Item label="Closed Won / Closed Lost">
                Won {formatMoney(waterfall.closedWon, rollup.currency)} · Lost {formatMoney(waterfall.closedLost, rollup.currency)}
              </DescriptionList.Item>
              <DescriptionList.Item label="Ending Open Pipeline">
                {formatMoney(waterfall.endingPipeline, rollup.currency)}
              </DescriptionList.Item>
            </DescriptionList>
          </Section>
        </>
      )}

      <Divider />

      <Section title="Rep Quota & Commit Rollup">
        <Table>
          <Table.Header>
            <Table.HeaderCell>Rep</Table.HeaderCell>
            <Table.HeaderCell>Quota</Table.HeaderCell>
            <Table.HeaderCell>Closed Won</Table.HeaderCell>
            <Table.HeaderCell>Commit</Table.HeaderCell>
            <Table.HeaderCell>Coverage</Table.HeaderCell>
            <Table.HeaderCell>At Risk</Table.HeaderCell>
          </Table.Header>
          <Table.Body>
            {rollup.reps.map((rep) => (
              <Table.Row key={rep.repId}>
                <Table.Cell>{rep.repName}</Table.Cell>
                <Table.Cell>{formatMoney(rep.quota, rollup.currency)}</Table.Cell>
                <Table.Cell>
                  {formatMoney(rep.closedWon, rollup.currency)} ({rep.attainmentPct}%)
                </Table.Cell>
                <Table.Cell>{formatMoney(rep.commit, rollup.currency)}</Table.Cell>
                <Table.Cell>{rep.coverageRatio}×</Table.Cell>
                <Table.Cell>
                  <Badge color={rep.atRiskCount > 0 ? "orange" : "green"}>
                    {rep.atRiskCount}
                  </Badge>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </Section>

      <Divider />

      <Section title={`At-Risk Deals Requiring Inspection (${atRiskDeals.length})`}>
        {atRiskDeals.length === 0 ? (
          <Typography.Body>All active deals in {rollup.period} are within healthy risk thresholds.</Typography.Body>
        ) : (
          <Table>
            <Table.Header>
              <Table.HeaderCell>Deal</Table.HeaderCell>
              <Table.HeaderCell>Owner</Table.HeaderCell>
              <Table.HeaderCell>Amount</Table.HeaderCell>
              <Table.HeaderCell>Health</Table.HeaderCell>
              <Table.HeaderCell>{workspace.methodology}</Table.HeaderCell>
              <Table.HeaderCell>Slips</Table.HeaderCell>
            </Table.Header>
            <Table.Body>
              {atRiskDeals.map((d) => (
                <Table.Row key={d.attioDealId}>
                  <Table.Cell>{d.dealName}</Table.Cell>
                  <Table.Cell>{d.ownerName}</Table.Cell>
                  <Table.Cell>{formatMoney(d.amount, d.currency)}</Table.Cell>
                  <Table.Cell>
                    <Badge color={d.riskLevel === "critical" ? "red" : "orange"}>
                      {d.healthScore}/100
                    </Badge>
                  </Table.Cell>
                  <Table.Cell>{d.meddpiccScore}%</Table.Cell>
                  <Table.Cell>{d.slipCount}×</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        )}
      </Section>
    </Stack>
  );
}

export default Extensions.definePage({
  name: "Forecast Command",
  variant: "full",
  Page: () => (
    <Suspense fallback={<LoadingState />}>
      <ForecastCommandBody />
    </Suspense>
  ),
});
