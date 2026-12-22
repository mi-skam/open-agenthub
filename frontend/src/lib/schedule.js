export function browserZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return !zone || zone === 'UTC' || /^[+-]/.test(zone) ? 'Etc/UTC' : zone
}

export function formatNextRun(value, zone = 'Etc/UTC', local = browserZone()) {
  if (!value) return 'No upcoming run'
  const date = new Date(value)
  function display(timeZone) {
    const formatter = new Intl.DateTimeFormat(undefined, {
      timeZone, weekday: 'short', day: 'numeric', month: 'short',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    })
    return { text: formatter.format(date), id: formatter.resolvedOptions().timeZone }
  }
  const viewer = display(local)
  try {
    const scheduled = display(zone || 'Etc/UTC')
    const label = `${scheduled.text} (${zone || 'Etc/UTC'})`
    // Include both dates because a morning run can be yesterday evening for the viewer.
    return scheduled.id === viewer.id ? label : `${label} = ${viewer.text} your time`
  } catch {
    // Older browser zone data may lack an identifier accepted by the controller.
    return viewer.text + ' your time'
  }
}
