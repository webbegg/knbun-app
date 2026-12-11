/** Whether the signed-in person still has to verify their email, and a way to mail the link again. */
export function useEmailVerification() {
  const { user, fetch: refreshSession } = useUserSession()
  const toast = useToast()
  const sending = ref(false)

  // Sessions from before verification existed have no flag; those accounts were grandfathered.
  const needsVerification = computed(() => user.value?.emailVerified === false)

  async function resend() {
    sending.value = true
    try {
      const { sent } = await $fetch<{ sent: boolean }>('/api/auth/verify-email/resend', { method: 'POST' })
      if (sent) {
        toast.add({ title: `Sent a new link to ${user.value?.email}`, icon: 'i-lucide-mail' })
      } else {
        await refreshSession()
        toast.add({ title: 'Your email is already verified', icon: 'i-lucide-badge-check' })
      }
    } catch (cause) {
      const error = cause as { data?: { statusMessage?: string }, statusMessage?: string }
      toast.add({ title: error.data?.statusMessage ?? error.statusMessage ?? 'Could not send the email', color: 'error', icon: 'i-lucide-circle-alert' })
    } finally {
      sending.value = false
    }
  }

  return { needsVerification, resend, sending, refreshSession }
}
