import { Star } from "lucide-react";
import { type ComponentProps, useId } from "react";

export function Rating({
  label,
  value,
  onValueChange,
  count = 5,
  name,
  required,
  form,
  className = "",
  ...props
}: Omit<ComponentProps<"fieldset">, "children"> & {
  label: string;
  value: number | null;
  onValueChange: (stars: number) => void;
  count?: number;
  required?: boolean;
}) {
  const group = useId();
  return (
    <fieldset {...props} form={form} className={`star-rating ${className}`}>
      <legend>{label}</legend>
      <div className="star-rating__options">
        {Array.from({ length: count }, (_, index) => {
          const stars = index + 1;
          return (
            <label key={stars} data-filled={stars <= (value ?? 0) || undefined}>
              <input
                type="radio"
                name={name ?? group}
                form={form}
                value={stars}
                aria-label={`${stars} ${stars === 1 ? "star" : "stars"}`}
                required={required}
                checked={stars === value}
                onChange={() => onValueChange(stars)}
              />
              <Star size={24} aria-hidden />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
