import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { appHref } from "../../../client";
import { Task } from "../../../shell/side";
import { Sign } from "../../../shell/sign";
import { ExternalLink } from "../../../workspace";
import type { HomeProps } from "../hub";
import { type Wing, wings } from "../places";
import { Heading } from "./clips";

export const FILM_PLACE = "Film and reviews";

/** The doors of one wing. */
export function Doors({
  doors,
  go,
  visit,
  onClose,
}: Pick<HomeProps, "go" | "visit"> &
  Pick<Wing, "doors"> & { onClose(): void }) {
  return (
    <ul className="hone-home__doors">
      {doors.map((door) => (
        <li key={door.name}>
          {"doc" in door ? (
            <ExternalLink href={appHref(door.doc)}>
              <Sign of={door.sign} />
              {door.name}
            </ExternalLink>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                if ("go" in door) go(...door.go);
                else visit?.(door.visit);
              }}
            >
              <Sign of={door.sign} />
              {door.name}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const wingsOf = ({ data, staff }: HomeProps) =>
  wings(data, staff, trainingPosition(data, staff) === "goalie");

/** Everything seen on film and what was made of it. */
export function FilmPlace(props: HomeProps & { onClose(): void }) {
  const film = wingsOf(props).find(({ name }) => name === "Film");
  return (
    <Task title={FILM_PLACE} paint="plus" onClose={props.onClose}>
      {film && <Doors {...props} doors={film.doors} />}
    </Task>
  );
}

/** The ways to train, under the drills of the library. */
export const TrainingWings = (props: HomeProps & { onClose(): void }) =>
  wingsOf(props)
    .filter(({ name }) => name !== "Film")
    .map(({ name, doors }) => (
      <section key={name} className="hone-home__wing" data-wing={name}>
        <Heading>{name}</Heading>
        <Doors {...props} doors={doors} />
      </section>
    ));
