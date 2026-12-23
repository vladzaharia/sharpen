import { Component, lazy, type ReactNode, Suspense } from "react";
import type { FilmPictureProps } from "./engine";
import { troubleOf, useFilmValue } from "./playhead";

/** `lazy` keeps a refusal for good, so each one after it asks anew. */
const engine = () =>
  lazy(() =>
    import("./engine").catch((error) => {
      // Here, not where it is shown: a film can be put away before it hears.
      Engine = engine();
      throw error;
    }),
  );
let Engine = engine();

/** The part of the app that plays film did not arrive. */
class Unloaded extends Component<{
  fail: (error: unknown) => void;
  children: ReactNode;
}> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.fail(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Nothing until the film is wanted, then the film itself. */
export function Picture(props: FilmPictureProps) {
  const { film } = props;
  const on = useFilmValue(film, (state) => state.wanted && !state.trouble);
  if (!on) return null;
  return (
    <Unloaded
      fail={(error) => {
        film.fail(troubleOf(error, navigator.onLine));
      }}
    >
      <Suspense>
        <Engine {...props} />
      </Suspense>
    </Unloaded>
  );
}
