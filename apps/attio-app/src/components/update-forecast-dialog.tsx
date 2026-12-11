import { Forms, showToast, Typography, useForm } from "attio/client";
import updateDealForecast from "../utils/update-deal-forecast.server";

const formSchema = {
  forecastCategory: Forms.string(),
  nextStep: Forms.string(),
};

export default function UpdateForecastDialog({
  recordId,
  initialCategory,
  initialNextStep,
  hideDialog,
}: {
  recordId: string;
  initialCategory: string;
  initialNextStep: string;
  hideDialog: () => void;
}) {
  const { Form, Combobox, TextInput, SubmitButton } = useForm(formSchema, {
    forecastCategory: initialCategory || "pipeline",
    nextStep: initialNextStep || "",
  });

  return (
    <Form
      onSubmit={async (values) => {
        try {
          await updateDealForecast({
            recordId,
            forecastCategory: values.forecastCategory,
            nextStep: values.nextStep,
          });
          await showToast({
            title: "Forecast updated",
            text: `Category set to ${values.forecastCategory.replace("_", " ")}`,
            variant: "success",
          });
          hideDialog();
        } catch {
          await showToast({
            title: "Could not update forecast",
            text: "Ensure this deal is synced and check your Cadence workspace connection in Settings.",
            variant: "error",
          });
        }
      }}
    >
      <Typography.Body>
        Set the commit category and mutual next step for weekly forecast rollups.
      </Typography.Body>
      <Combobox
        label="Forecast Category"
        name="forecastCategory"
        options={[
          { label: "Commit", value: "commit" },
          { label: "Most Likely", value: "most_likely" },
          { label: "Best Case", value: "best_case" },
          { label: "Upside", value: "upside" },
          { label: "Pipeline", value: "pipeline" },
          { label: "Omitted", value: "omitted" },
        ]}
      />
      <TextInput label="Mutual Next Step" name="nextStep" />
      <SubmitButton label="Save Forecast" />
    </Form>
  );
}
