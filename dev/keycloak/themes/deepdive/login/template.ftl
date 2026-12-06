<#-- deepdive's frame for every sign-in page (Keycloak's base template, laid out as a brand panel and a card). The
     sections each page fills (header, show-username, form, socialProviders, info) are as in base. -->
<#import "footer.ftl" as loginFooter>
<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false>
<!DOCTYPE html>
<html class="${properties.kcHtmlClass!}" lang="${(locale.currentLanguageTag)!'en'}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex, nofollow">
    <meta name="color-scheme" content="light dark">
    <title>${msg("loginTitle",(realm.displayName!''))}</title>
    <link rel="icon" href="${url.resourcesPath}/img/favicon.ico" type="image/x-icon">
    <#if properties.styles?has_content>
        <#list properties.styles?split(' ') as style>
            <link href="${url.resourcesPath}/${style}" rel="stylesheet" />
        </#list>
    </#if>
    <#if properties.scripts?has_content>
        <#list properties.scripts?split(' ') as script>
            <script src="${url.resourcesPath}/${script}" type="text/javascript"></script>
        </#list>
    </#if>
    <script type="importmap">{ "imports": { "rfc4648": "${url.resourcesCommonPath}/vendor/rfc4648/rfc4648.js" } }</script>
    <#if scripts??>
        <#list scripts as script>
            <script src="${script}" type="text/javascript"></script>
        </#list>
    </#if>
    <script type="module">
        import { startSessionPolling } from "${url.resourcesPath}/js/authChecker.js";
        startSessionPolling("${url.ssoLoginInOtherTabsUrl?no_esc}");
    </script>
</head>

<#-- where a stale sign-in page starts afresh (js/fresh.js): the app's sign-in, which comes back where the person was going -->
<#assign ddApp = (client.baseUrl)!''>
<body class="${properties.kcBodyClass!} ${bodyClass}"<#if ddApp?has_content> data-dd-fresh="${ddApp?remove_ending('/')}/auth/restart" data-dd-fresh-after="${properties.ddFreshAfterSeconds!'1500'}"</#if>>
<div class="${properties.kcLoginClass!}">
    <aside id="kc-header" class="${properties.kcHeaderClass!}">
        <div id="kc-header-wrapper" class="${properties.kcHeaderWrapperClass!}">
            <span class="dd-wordmark"><img class="dd-word" src="${url.resourcesPath}/img/deepdive-wordmark.svg" alt="deepdive"></span>
            <span class="dd-tagline">${msg("brandTagline")}</span>
            <span class="dd-by">${msg("brandBy")}</span>
        </div>
    </aside>

    <main class="dd-main">
        <button type="button" class="dd-mode" id="dd-mode" data-to-dark="${msg('modeToDark')}" data-to-light="${msg('modeToLight')}"
                aria-label="${msg('modeToDark')}" title="${msg('modeToDark')}"><i class="dd-icon dd-icon-mode" aria-hidden="true"></i></button>

        <div class="${properties.kcFormCardClass!}">
            <header class="${properties.kcFormHeaderClass!}">
                <#if !(auth?has_content && auth.showUsername() && !auth.showResetCredentials())>
                    <h1 id="kc-page-title"><#nested "header"></h1>
                <#else>
                    <#nested "show-username">
                    <h1 id="kc-page-title"><#nested "header"></h1>
                    <div id="kc-username" class="dd-username">
                        <span id="kc-attempted-username">${auth.attemptedUsername}</span>
                        <a id="reset-login" href="${url.loginRestartFlowUrl}" title="${msg("restartLoginTooltip")}" aria-label="${msg("restartLoginTooltip")}">
                            <i class="${properties.kcResetFlowIcon!}" aria-hidden="true"></i>
                        </a>
                    </div>
                </#if>
                <#if displayRequiredFields>
                    <p class="dd-required-note"><span class="required">*</span> ${msg("requiredFields")}</p>
                </#if>
            </header>

            <div id="kc-content">
                <div id="kc-content-wrapper">
                    <#-- App-initiated actions should not see warning messages about the need to complete the action -->
                    <#if displayMessage && message?has_content && (message.type != 'warning' || !isAppInitiatedAction??)>
                        <div class="${properties.kcAlertClass!} dd-alert-${message.type}" role="<#if message.type = 'error'>alert<#else>status</#if>">
                            <#if message.type = 'success'><i class="${properties.kcFeedbackSuccessIcon!}" aria-hidden="true"></i></#if>
                            <#if message.type = 'warning'><i class="${properties.kcFeedbackWarningIcon!}" aria-hidden="true"></i></#if>
                            <#if message.type = 'error'><i class="${properties.kcFeedbackErrorIcon!}" aria-hidden="true"></i></#if>
                            <#if message.type = 'info'><i class="${properties.kcFeedbackInfoIcon!}" aria-hidden="true"></i></#if>
                            <span class="${properties.kcAlertTitleClass!}">${kcSanitize(message.summary)?no_esc}</span>
                        </div>
                    </#if>

                    <#nested "form">

                    <#if auth?has_content && auth.showTryAnotherWayLink()>
                        <form id="kc-select-try-another-way-form" action="${url.loginAction}" method="post">
                            <div class="${properties.kcFormGroupClass!}">
                                <input type="hidden" name="tryAnotherWay" value="on"/>
                                <a href="#" id="try-another-way" onclick="document.forms['kc-select-try-another-way-form'].requestSubmit();return false;">${msg("doTryAnotherWay")}</a>
                            </div>
                        </form>
                    </#if>

                    <#nested "socialProviders">

                    <#if displayInfo>
                        <div id="kc-info" class="${properties.kcSignUpClass!}">
                            <div id="kc-info-wrapper" class="${properties.kcInfoAreaWrapperClass!}">
                                <#nested "info">
                            </div>
                        </div>
                    </#if>
                </div>
            </div>
            <@loginFooter.content/>
        </div>
    </main>
</div>
</body>
</html>
</#macro>
