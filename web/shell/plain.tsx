import plain from "./plain.css?url";
import { Task, type TaskProps } from "./side";
import { Styles } from "./styles";

/** A place that is a short list in a sheet: plain and calm, whatever the volume around it. */
export function Plain({ className = "", ...props }: TaskProps) {
  return (
    <>
      <Styles href={plain} />
      <Task {...props} className={`shell-plain ${className}`} />
    </>
  );
}
