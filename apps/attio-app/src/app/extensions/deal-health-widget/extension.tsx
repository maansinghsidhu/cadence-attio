import {
  Extensions,
  showDialog,
  useAsyncCache,
  Widget,
} from "attio/client";
import { Suspense } from "react";
import UpdateForecastDialog from "../../../components/update-forecast-dialog";
import getDealInspection from "../../../utils/get-deal-inspection.server";

function DealHealthWidgetBody({ recordId }: { recordId: string }) {
  const {
    values: { data },
  } = useAsyncCache({
    data: [getDealInspection, recordId],
  });

  const { deal, methodology, notSynced } = data;
  if (notSynced || !deal) {
    return (
      <Widget.TextWidget>
        <Widget.Title>Cadence Forecast</Widget.Title>
        <Widget.Text.Primary>Deal not synced yet</Widget.Text.Primary>
        <Widget.Text.Secondary>
          Connect your workspace API key in Settings &amp; Sync to score this deal.
        </Widget.Text.Secondary>
      </Widget.TextWidget>
    );
  }

  const catLabel = (deal.managerCategory ?? deal.forecastCategory).replace("_", " ").toUpperCase();

  return (
    <Widget.TextWidget
      onTrigger={async () => {
        await showDialog({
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
    >
      <Widget.Title>Cadence Forecast</Widget.Title>
      <Widget.Text.Primary>
        Health {deal.healthScore}/100 · {catLabel}
      </Widget.Text.Primary>
      <Widget.Text.Secondary>
        {methodology} {deal.meddpiccScore}% · {deal.slipCount}× slipped · {deal.signals.length} risk signal(s)
      </Widget.Text.Secondary>
    </Widget.TextWidget>
  );
}

export default Extensions.defineExtension({
  type: "record-widget",
  id: "cadence-deal-health-widget",
  label: "Cadence Deal Health",
  objects: "deals",
  Widget: ({ recordId }) => (
    <Suspense fallback={<Widget.Loading />}>
      <DealHealthWidgetBody recordId={recordId} />
    </Suspense>
  ),
});
