import IdeaCaptureModal from '#layers/ideas/app/components/IdeaCaptureModal.vue'

// The capture box (M4 S7) is one overlay for the whole app: the "Capture idea" command and the
// Ideas page's button open the same one, so it works from any page of the workspace.
let box: ReturnType<ReturnType<typeof useOverlay>['create']> | undefined

export function openCaptureBox() {
  box ??= useOverlay().create(IdeaCaptureModal)
  void box.open()
}
