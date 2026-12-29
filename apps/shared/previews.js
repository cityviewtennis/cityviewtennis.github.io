// Responses to updates don't include photo previews (they live in a separate tab),
// so keep the ones already shown, matched by attachment position.
export function keepPreviews(updated, previous) {
	if (!previous?.attachments?.length) return updated;
	return {
		...updated,
		attachments: updated.attachments.map((file, index) => (file.thumb || !previous.attachments[index]?.thumb
			? file : { ...file, thumb: previous.attachments[index].thumb })),
	};
}
