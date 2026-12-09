import { BODY_SETS, type Body } from '../content';
import { useAppStore } from '../store';

const BODIES: Body[] = ['male', 'female'];
const LABEL: Record<Body, string> = { male: 'Male', female: 'Female' };

/**
 * Male / Female segmented control. Real radio buttons, so arrow keys and screen readers work
 * as they should. Hidden for the placeholder shapes, which have no second body.
 */
export function BodySwitch() {
  const requested = useAppStore((s) => s.requestedSet);
  const switchBody = useAppStore((s) => s.switchBody);
  if (requested === 'demo') return null;

  return (
    <fieldset className="body-switch">
      <legend className="sr-only">Body</legend>
      {BODIES.map((body) => (
        <label key={body} className="body-option">
          <input
            type="radio"
            name="body"
            value={body}
            checked={requested === BODY_SETS[body]}
            onChange={() => switchBody(body)}
          />
          <span>{LABEL[body]}</span>
        </label>
      ))}
    </fieldset>
  );
}
