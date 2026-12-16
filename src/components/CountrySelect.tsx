import type { CountryOption } from "@/lib/services/countries";

/**
 * Country dropdown fed by the platform-maintained countries list (Admin → Countries).
 * Submits the ISO code; native <select> so typing a letter jumps to matching countries.
 */
export function CountrySelect({ countries, defaultValue, value, onChange, name = "country", required, id, placeholder = "Select a country" }: {
  countries: CountryOption[];
  defaultValue?: string | null;
  /** controlled mode */
  value?: string;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  name?: string;
  required?: boolean;
  id?: string;
  placeholder?: string;
}) {
  return (
    <select id={id} name={name} {...(value !== undefined ? { value, onChange } : { defaultValue: defaultValue ?? "" })} required={required} className="input" autoComplete="country">
      <option value="">{placeholder}</option>
      {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
    </select>
  );
}
