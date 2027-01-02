// Takes the key marks from the app to the sidetone without going through the window.
onmessage = e => {
  const { url, port } = e.data
  const go = () => {
    const w = new WebSocket(url)
    w.onmessage = x => port.postMessage(JSON.parse(x.data))
    w.onclose = () => { port.postMessage({ down: false, at: Date.now() }); setTimeout(go, 800) }
  }
  go()
}
