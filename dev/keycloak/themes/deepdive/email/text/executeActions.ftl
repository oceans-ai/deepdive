<#ftl output_format="plainText">
<#assign invitedTo = (user.attributes.invitedTo)!"" invitedBy = (user.attributes.invitedBy)!"">
<#if invitedTo?has_content>
${msg("inviteTitle", invitedTo)}

${msg("inviteBody", (invitedBy?has_content)?then(invitedBy, msg("someone")), invitedTo)}
${msg("inviteSteps")}
<#else>
${msg("actionsTitle")}

${msg("actionsBody")}
</#if>

${link}

${msg("linkLasts", linkExpirationFormatter(linkExpiration))}
