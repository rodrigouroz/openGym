import { isCustomEx } from '../lib/exercises.js'
import { mediaOf, cleanUrl } from '../lib/media-refs.js'
import { t, exerciseNameFor } from '../lib/i18n.js'
import Media, { Thumb } from './Media.jsx'
import Icon from './Icon.jsx'

// Whether an exercise has anything for the workout's media slot to show: the dataset's animation
// for a built-in, its own photo, video or link for a custom one (CustomMedia.jsx).
export const hasWorkoutMedia = ex => !!ex && (isCustomEx(ex) ? !!(mediaOf(ex) || cleanUrl(ex.url)) : !!ex.gif)

export default function WorkoutThumb({ ex, onExpand, buttonRef, still }) {
  return <button ref={buttonRef} type="button" className="wthumb" aria-expanded={false}
    aria-label={t('View the animation for {0} full size', exerciseNameFor(ex))} onClick={onExpand}>
    {isCustomEx(ex) || still ? <Thumb ex={ex} /> : <Media ex={ex} thumbnail />}
    <span className="wthumb-x" aria-hidden="true"><Icon name="expand" /></span>
  </button>
}
