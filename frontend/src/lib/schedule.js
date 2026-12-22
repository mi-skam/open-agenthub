export function browserZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return !zone || zone === 'UTC' || /^[+-]/.test(zone) ? 'Etc/UTC' : zone
}

export function formatNextRun(value, zone = 'Etc/UTC', local = browserZone()) {
  if (!value) return 'No upcoming run'
  const date = new Date(value)
  function display(timeZone) {
    const formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone, dateStyle: 'short', timeStyle: 'medium'
    })
    return { text: `${formatter.format(date)} ${timeZone}`, id: formatter.resolvedOptions().timeZone }
  }
  const viewer = display(local)
  try {
    const scheduled = display(zone || 'Etc/UTC')
    return scheduled.id === viewer.id ? scheduled.text : `${scheduled.text} (your time · ${viewer.text})`
  } catch {
    // Older browser zone data may lack an identifier accepted by the controller.
    return viewer.text
  }
}
