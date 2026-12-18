export const mergePartyMembers = (members: string[], addedMembers: string[], currentUsername: string): string[] => {
  const mergedMembers = [...members];
  for (const rawMember of addedMembers) {
    const member = rawMember.trim().toLowerCase();
    if (!member || member === currentUsername || mergedMembers.includes(member)) continue;
    mergedMembers.push(member);
  }
  return mergedMembers;
};
