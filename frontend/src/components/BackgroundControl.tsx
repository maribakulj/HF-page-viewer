import { LOW_CONFIDENCE, MEDIUM_CONFIDENCE, TONE_COLORS } from "../blankSheet";
import type { ConfidenceTone, PageBackground } from "../blankSheet";

const options: { id: PageBackground; label: string; title: string }[] = [
  { id: "scan", label: "Scan", title: "Show the page image" },
  { id: "faded", label: "Faded", title: "Dim the page image under the word boxes" },
  { id: "blank", label: "Blank", title: "Hide the page image and draw the OCR text on white" },
];

const percent = (value: number): string => `${Math.round(value * 100)}%`;
const legend: { tone: ConfidenceTone; label: string }[] = [
  { tone: "high", label: `≥ ${percent(MEDIUM_CONFIDENCE)} or not encoded` },
  { tone: "medium", label: `${percent(LOW_CONFIDENCE)}–${percent(MEDIUM_CONFIDENCE)}` },
  { tone: "low", label: `< ${percent(LOW_CONFIDENCE)}` },
  { tone: "empty", label: "no text" },
];

export function BackgroundControl({
  background,
  imageAvailable,
  onChange,
}: {
  background: PageBackground;
  imageAvailable: boolean;
  onChange: (background: PageBackground) => void;
}) {
  return (
    <fieldset className="layer-controls">
      <legend>Page background</legend>
      <div className="background-options">
        {options.map((option) => (
          <button
            type="button"
            key={option.id}
            title={option.title}
            aria-pressed={background === option.id}
            disabled={!imageAvailable && option.id !== "blank"}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {background !== "scan" && (
        <ul className="confidence-legend" aria-label="Word confidence colours">
          {legend.map(({ tone, label }) => <li key={tone}><span style={{ background: TONE_COLORS[tone].bar }} />{label}</li>)}
        </ul>
      )}
    </fieldset>
  );
}
