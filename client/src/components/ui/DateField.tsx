import { TextField } from "./TextField.tsx";
import type { TextFieldProps } from "./TextField.tsx";

// Native <input type="date"> — no datepicker dependency. It emits exactly the
// strict `YYYY-MM-DD` the server's z.iso.date() expects.
export function DateField(props: Omit<TextFieldProps, "type">) {
  return <TextField type="date" {...props} />;
}
