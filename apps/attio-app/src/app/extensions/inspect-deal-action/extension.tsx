import { Extensions, showDialog } from "attio/client";
import UpdateForecastDialog from "../../../components/update-forecast-dialog";

export default Extensions.defineExtension({
  type: "record-action",
  id: "cadence-update-forecast-action",
  label: "Update Cadence forecast",
  icon: "Sales",
  objects: ["deals"],
  onTrigger: async ({ recordId }) => {
    await showDialog({
      title: "Update Deal Forecast & Next Step",
      Dialog: ({ hideDialog }) => (
        <UpdateForecastDialog
          recordId={recordId}
          initialCategory="commit"
          initialNextStep=""
          hideDialog={hideDialog}
        />
      ),
    });
  },
});
