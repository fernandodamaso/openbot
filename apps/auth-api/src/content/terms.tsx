import { Link } from "@tanstack/solid-router";

const CONTACT_EMAIL = "hello@openbot.run";
const REFUND_EMAIL = "refund@openbot.run";
const PRIVACY_EMAIL = "privacy@openbot.run";
const PRICING_LABEL = "http://openbot.run/pricing";

export function Terms() {
  return (
    <>
      <p>Please read the Terms &amp; Conditions carefully before you start to use the Platform.</p>

      <h2>Acceptance of the Terms &amp; Conditions</h2>
      <p>
        These Terms &amp; Conditions ("Terms") govern the use of OpenBot and form a legally binding agreement between
        you and OpenBot. By accessing or using the Services, you agree to these Terms. If you are acting on behalf of an
        organization, you represent that you have the authority to accept these Terms on its behalf.
      </p>

      <h2>Accounts and Eligibility</h2>
      <p>
        To access or use the Platform, you must be at least 16 years old and have the legal capacity to enter into a
        binding agreement. By using the Platform, you represent that you meet these requirements.
      </p>
      <p>
        You are responsible for maintaining the confidentiality and security of your account credentials and for all
        activities conducted through your account. You agree to notify OpenBot without undue delay if you become aware
        of any unauthorised access to or use of your account or any other security incident affecting your account.
      </p>

      <h2>Services description</h2>
      <p>
        OpenBot is a source-available platform that enables users to create, configure, manage, and collaborate with
        artificial intelligence agents ("AI Agents").
      </p>
      <p>Depending on the selected functionality, users can:</p>
      <ul>
        <li>create and customise AI Agents for specific tasks and workflows;</li>
        <li>organise AI Agents into teams and shared working environments;</li>
        <li>assign tasks, manage queues, and schedule recurring activities;</li>
        <li>enable communication and collaboration between AI Agents;</li>
        <li>connect external AI providers, applications, tools, and services;</li>
        <li>manage agent workspaces, files, and generated outputs;</li>
        <li>access supported browser automation and computer interaction features;</li>
        <li>discover, install, and share agents, plugins, and skills through the Marketplace;</li>
        <li>collaborate with other authorised users;</li>
        <li>operate OpenBot on their own devices or servers or through optional hosted server services;</li>
        <li>create, test, export, publish, and share applications, websites, and games;</li>
        <li>access interactive applications and publicly shared content;</li>
        <li>enable voice interactions and meeting-related functionalities;</li>
        <li>configure proactive activities, automated workflows, and external event triggers;</li>
        <li>connect server environments and external applications; and</li>
        <li>authorise AI Agents to perform purchases and other supported transactions.</li>
      </ul>
      <p>OpenBot acts as a software environment for accessing and coordinating AI technologies.</p>
      <p>
        The availability of individual features may depend on the user's device, operating system, selected AI provider,
        connected services, account configuration, and subscription plan.
      </p>

      <h2>Non-Commercial Use</h2>
      <p>
        OpenBot is available free of charge for personal and non-commercial use, subject to the software licence
        applicable to the relevant version.
      </p>
      <p>
        Users may operate OpenBot on their own computers without purchasing a Hosted Server or a Commercial License.
      </p>

      <h2>Commercial Use</h2>
      <p>
        Commercial Use of OpenBot requires a valid Commercial License, unless otherwise permitted under the applicable
        software licence.
      </p>
      <p>OpenBot offers two Commercial License plans:</p>
      <ul>
        <li>Starter License – intended for one individual user (one Seat).</li>
        <li>
          Team License – intended for teams of at least two individual users (a minimum of two Seats), with the option
          to purchase additional Seats.
        </li>
      </ul>
      <p>
        Each Seat is assigned to one individual and may not be shared between users. AI Agents do not count as Seats.
      </p>
      <p>
        Where OpenBot is connected to a third-party platform or service, including Slack or Discord, a separate Seat is
        required for each individual who uses OpenBot through that integration, even if the integration is configured
        and the OpenBot server is operated by a single User. The number of required Seats is determined by the number of
        individuals using OpenBot, regardless of who owns or operates the server.
      </p>
      <p>
        Commercial License subscriptions are available with monthly or annual billing periods. Current pricing and plan
        details are available on the <Link to="/pricing">{PRICING_LABEL}</Link> page.
      </p>
      <p>
        The detailed rules governing Commercial Licenses, including Seat assignments, additional Seats, renewals,
        cancellations, and commercial usage rights, are set out in the separate{" "}
        <Link to="/commercial-license">OpenBot Commercial License Agreement</Link>.
      </p>

      <h2>Hosted Server Services</h2>
      <p>
        OpenBot offers optional Hosted Server Services, allowing users to operate OpenBot on hosted infrastructure
        instead of their own computers or independently managed servers.
      </p>
      <p>
        The available Hosted Server plans include Starter, Standard, and Pro, which differ in their intended use,
        available resources, storage capacity, performance, and other technical characteristics.
      </p>
      <p>A monthly data transfer limit of 10 TB applies per Hosted Server.</p>
      <p>
        Hosted Server Services are purchased separately from Commercial Licenses. Purchasing a Hosted Server does not
        grant a Commercial License, and purchasing a Commercial License does not include a Hosted Server.
      </p>
      <p>
        Hosted Server subscriptions are available with monthly or annual billing periods. Current pricing, available
        plans, and their technical specifications are presented on the <Link to="/pricing">{PRICING_LABEL}</Link> page.
      </p>

      <h2>Pricing and Plan Selection</h2>
      <p>
        Users may select a Hosted Server plan and a Commercial License plan independently, according to their intended
        use and applicable licensing requirements.
      </p>
      <p>
        Discounts may be available for annual billing or for purchasing Hosted Server Services together with Commercial
        Licenses. The applicable discounts and final charges are presented before completing the purchase.
      </p>
      <p>All payments for Commercial Licenses and Hosted Server subscriptions are processed through Stripe.</p>
      <p>
        The renewal, cancellation, and termination of Commercial Licenses are governed by the Commercial License
        Agreement. The corresponding conditions for Hosted Server subscriptions are governed by the relevant provisions
        of these Terms.
      </p>

      <h2>Conclusion and Duration of the Agreement</h2>
      <p>
        An agreement for the use of the OpenBot Platform is concluded when the User completes the registration process
        and accepts these Terms.
      </p>
      <p>
        The use of OpenBot software is subject to the licence applicable to the relevant software version. Commercial
        Use is governed by the separate OpenBot Commercial License Agreement, which sets out the conditions for
        obtaining, renewing, and terminating Commercial Licenses.
      </p>
      <p>
        An agreement for paid Hosted Server Services is concluded upon completion of the applicable purchasing process.
        The provision of Hosted Server Services begins following successful payment confirmation and activation of the
        relevant server. Hosted Server subscriptions are separate from Commercial Licenses.
      </p>
      <p>
        The agreement for access to the Platform remains in effect until terminated in accordance with these Terms. The
        duration, renewal, and termination of Commercial Licenses and Hosted Server subscriptions are governed by their
        respective contractual conditions.
      </p>

      <h2>Technical Requirements</h2>
      <p>
        Access to and use of OpenBot requires a compatible device, an operating system supported by the relevant
        software version, and any additional technical components necessary for the selected functionalities.
      </p>
      <p>
        An internet connection is required for account registration, authentication, and certain online functionalities,
        including Hosted Server Services, remote access, and third-party integrations. Depending on the selected
        configuration, certain functionalities may require additional software, compatible AI models, or access to
        external services.
      </p>
      <p>
        Users operating OpenBot on their own devices or independently managed infrastructure are responsible for
        ensuring that their operating environment meets the applicable technical requirements and is appropriately
        configured and maintained.
      </p>
      <p>
        Information about supported operating systems, compatibility, installation procedures, and other technical
        requirements is available through the official OpenBot website and documentation.
      </p>

      <h2>Acceptable Use and Prohibited Activities</h2>
      <p>
        You agree to use the Platform and the Services in accordance with applicable laws, these Terms, and the rights
        of other users and third parties.
      </p>
      <p>You must not use the Platform, AI Agents, integrations, or other functionalities to:</p>
      <ul>
        <li>engage in unlawful, fraudulent, deceptive, or otherwise prohibited activities;</li>
        <li>
          infringe intellectual property rights, confidentiality obligations, privacy rights, or other legally protected
          interests;
        </li>
        <li>
          access or attempt to access accounts, systems, networks, files, or information without appropriate
          authorisation;
        </li>
        <li>introduce, distribute, or execute malware, malicious code, or other harmful software;</li>
        <li>
          interfere with the security, integrity, availability, or proper functioning of the Platform or connected
          systems;
        </li>
        <li>
          circumvent authentication mechanisms, access controls, or other technical restrictions without authorisation;
        </li>
        <li>impersonate another person or organisation or misrepresent your authority to act on their behalf;</li>
        <li>publish, transmit, or otherwise make available unlawful content; or</li>
        <li>
          instruct or authorise AI Agents to perform activities that would be unlawful if carried out directly by the
          user.
        </li>
      </ul>
      <p>
        You are responsible for ensuring that activities performed through the Platform, including automated tasks and
        interactions with external systems, remain within the scope of your legal rights and authorisations.
      </p>
      <p>
        OpenBot may take appropriate and proportionate measures in response to violations of these Terms, subject to
        applicable law.
      </p>

      <h2>Software Licence and Intellectual Property</h2>
      <p>
        The Software is made available under the licence applicable to the relevant version. The applicable software
        licences are available through the official OpenBot source code repository.
      </p>
      <p>
        Commercial Use of OpenBot requires a valid Commercial License, unless otherwise permitted under the applicable
        software licence. The relevant rights and conditions are governed by the separate OpenBot Commercial License
        Agreement.
      </p>
      <p>
        OpenBot and its associated intellectual property rights belong to Synthetify Labs sp. z o.o., except for
        third-party components, which remain subject to their respective licences.
      </p>
      <p>
        The OpenBot name, logos, trademarks, and other branding elements are protected by applicable intellectual
        property laws. Users may not use these materials without authorisation, except as permitted under applicable law
        or the relevant licence.
      </p>

      <h2>User Content and Intellectual Property Rights</h2>
      <p>
        Users may create, upload, import, submit, or otherwise make available documents, files, instructions, source
        code, agent configurations, and other materials through the Platform.
      </p>
      <p>Users retain their rights to User Content to the extent that such rights exist under applicable law.</p>
      <p>
        By providing User Content, you represent that you hold the necessary rights or authorisations to use that
        content and to make it available through the functionalities you choose to enable.
      </p>
      <p>
        You are responsible for ensuring that User Content does not infringe the rights of third parties or violate
        applicable laws.
      </p>
      <p>
        Where you choose to publish or share User Content through OpenBot's public sharing functionalities, you grant
        OpenBot a non-exclusive, worldwide, royalty-free licence to host, reproduce, display, distribute, and
        technically adapt that content solely to the extent necessary to provide the relevant publication or sharing
        functionality.
      </p>
      <p>
        This licence does not transfer ownership of User Content to OpenBot. It applies for the period during which the
        relevant content is made available through the Services, together with any additional period reasonably
        necessary to complete its removal, subject to applicable law.
      </p>
      <p>
        OpenBot does not acquire ownership of User Content solely because it is created, stored, or processed using the
        Platform.
      </p>

      <h2>AI-Generated Outputs</h2>
      <p>
        AI Agents may generate text, documents, source code, recommendations, analyses, images, or other outputs using
        the AI providers and configurations selected by users.
      </p>
      <p>
        The availability and scope of rights in AI Outputs depend on applicable intellectual property laws and, where
        relevant, the terms of the selected AI provider.
      </p>
      <p>
        OpenBot does not independently guarantee that AI Outputs qualify for intellectual property protection, are
        original, or do not resemble content generated for other users.
      </p>
      <p>
        Users are responsible for reviewing AI Outputs and ensuring that their intended use complies with applicable
        laws and third-party rights.
      </p>

      <h2>OpenBot Credits</h2>
      <p>
        OpenBot Credits ("Credits") are prepaid units that may be used to access selected functionalities and services
        available through the Platform, including image and video generation, website hosting, interactive application
        functionalities, and selected third-party integrations.
      </p>
      <p>
        Users may purchase Credits through a one-time payment. A Credits purchase does not constitute a subscription and
        does not create any recurring payment obligation. The number of Credits, the applicable purchase price, the
        currency, and any taxes are displayed before the transaction is completed. All payments for Credits are
        processed through Stripe.
      </p>
      <p>
        Upon successful confirmation of payment, the purchased Credits are added to the designated balance and made
        available for use.
      </p>
      <p>Purchased Credits do not expire.</p>

      <h3>Complimentary Credits</h3>
      <p>
        Upon registration, eligible Users receive 10 complimentary Credits (Welcome Credits) to explore selected image
        and video generation functionalities available through the Platform.
      </p>
      <p>
        Welcome Credits do not expire and cannot be transferred to a server balance. They may only be used with selected
        generation models and must cover the entire cost of an individual generation operation. Welcome Credits cannot
        be combined with other Credits within the same generation operation.
      </p>
      <p>
        Paid Commercial Licenses include 50 complimentary Credits for each assigned Seat per monthly allocation period,
        regardless of whether the Commercial License is billed monthly or annually. These Credits are allocated to the
        account of the User to whom the relevant Seat has been assigned.
      </p>
      <p>
        Where a Seat is assigned within the first 72 hours of the monthly allocation period, the User receives the full
        allocation of 50 Credits. Where a Seat is assigned after this period, the number of Credits is calculated
        proportionately to the remaining duration of the relevant allocation period.
      </p>
      <p>
        If a Seat is reassigned to another User, the previous User retains the Credits already granted until their
        expiration. Reassignment of a Seat does not guarantee an additional allocation of Credits to the newly assigned
        User during the same monthly allocation period.
      </p>
      <p>
        Complimentary Credits granted under a paid Commercial License expire at the end of the relevant monthly
        allocation period. Unused Credits do not accumulate or carry over to subsequent periods. Where such Credits are
        transferred to a server balance, they retain their original expiration date.
      </p>
      <p>
        Free trials do not include complimentary Credits under a Commercial License. Separate transitional rules may
        apply to Commercial Licenses purchased before the introduction of the current Credit allocation system.
      </p>
      <p>Complimentary Credits have no cash value and are not refundable, except where required by applicable law.</p>
      <p>
        AI Agents and automated workflows may consume Credits automatically, subject to applicable spending limits and
        approval settings. Cancelling a task may not prevent the consumption of Credits for operations already performed
        or irreversibly initiated, without prejudice to the User's statutory rights.
      </p>

      <h3>Credit Codes</h3>
      <p>
        OpenBot may offer promotional Credit Codes that enable eligible Users to obtain a specified number of Credits.
      </p>
      <p>Each Credit Code may be subject to individual conditions, including:</p>
      <ul>
        <li>the number of Credits granted upon redemption;</li>
        <li>eligibility requirements;</li>
        <li>individual and overall redemption limits, including single-use restrictions;</li>
        <li>the deadline for redeeming the Credit Code;</li>
        <li>the validity period of the granted Credits;</li>
        <li>restrictions on transferring Credits to a server balance.</li>
      </ul>
      <p>The applicable conditions are communicated to Users before redemption.</p>
      <p>
        OpenBot reserves the right to invalidate Credit Codes in cases of fraud, misuse, or violation of the applicable
        promotional conditions, without prejudice to the User's statutory rights.
      </p>

      <h3>Credit Balances and Transfers</h3>
      <p>
        Users may purchase Credits for their own balance or for the balance of a server where they are active members.
      </p>
      <p>
        The owner of a server may transfer Credits between the owner's own balance and the balance of that server,
        subject to the restrictions applicable to the relevant type of Credits, including Welcome Credits and Credits
        obtained through Credit Codes.
      </p>
      <p>
        Credits cannot be transferred to another User's account, sold, withdrawn, or exchanged for money, and they do
        not constitute currency, electronic money, or any other financial instrument.
      </p>
      <p>
        When a server is removed or deleted, any Credits remaining on its balance are transferred to the balance of the
        server owner.
      </p>
      <p>
        If a payment for Credits intended for a server is completed after that server has been removed, the purchased
        Credits are added to the balance of the User who made the payment.
      </p>

      <h3>Use of Credits</h3>
      <p>Credits may be used to access selected functionalities available through the Platform, including:</p>
      <ul>
        <li>image and video generation;</li>
        <li>additional Hosted Site publishing slots;</li>
        <li>interactive application functionalities and related resource consumption;</li>
        <li>selected third-party integrations, including Gmail, Google Calendar, and Google Drive.</li>
      </ul>
      <p>
        The number of Credits required to use a particular functionality depends on its technical characteristics,
        applicable usage limits, selected configuration, and pricing rules.
      </p>
      <p>
        Certain functionalities may include complimentary usage allowances. Once an applicable allowance has been
        exhausted, further use may require the consumption of Credits, subject to the applicable spending limits and
        settings.
      </p>
      <p>
        Applicable Credit charges, usage limits, and pricing conditions are displayed through the relevant interface or
        service information.
      </p>
      <p>
        Text-based conversations with AI Agents do not themselves consume OpenBot Credits. However, activities initiated
        during such conversations may consume Credits or generate charges imposed by external service providers.
      </p>
      <p>
        Credits are consumed for performing the relevant generation operation, regardless of whether the resulting AI
        Output meets the User's subjective expectations or preferences. Due to the nature of artificial intelligence
        technologies, OpenBot does not guarantee that generated outputs will meet the User's expected quality, accuracy,
        or aesthetic requirements. Dissatisfaction with a generated output does not, in itself, entitle the User to a
        refund or restoration of consumed Credits, without prejudice to the User's statutory rights.
      </p>

      <h3>Refunds and Chargebacks in Relation to Credits</h3>
      <p>
        Once purchased Credits have been used to generate images or videos, the consumed Credits are non-refundable.
      </p>
      <p>
        Purchased Credits are generally non-refundable, except where a refund or other remedy is required under
        applicable law.
      </p>
      <p>
        The voluntary 2-hour refund offer described in the "Consumer Right of Withdrawal" section does not apply to
        Credits.
      </p>
      <p>
        Nothing in this section limits or excludes any mandatory consumer rights under applicable law, including
        statutory rights of withdrawal and remedies in the event of non-conforming digital content or services.
      </p>
      <p>
        If a payment for purchased Credits is refunded or a payment dispute is resolved against OpenBot, OpenBot may
        deduct the Credits associated with that payment from the balance to which they were originally added, up to the
        number of Credits remaining on that balance.
      </p>

      <h3>Image and Video Generation and Storage</h3>
      <p>
        For image and video generation, OpenBot transmits prompts, reference images, and generated outputs without
        storing their contents centrally. Generated images and videos are retained by generation providers for a minimum
        of 3 days and may be retained for longer depending on the applicable provider's retention practices.
      </p>
      <p>
        Completed outputs are delivered to the User's device, where they may be saved by the User. If the application is
        closed before generation is complete, the generated file may remain temporarily available from the generation
        provider for retrieval when the application is reopened.
      </p>
      <p>
        This functionality is intended solely for the temporary recovery of generated images and does not constitute a
        general storage or backup service. Users are responsible for downloading and saving any images or videos they
        wish to retain beyond temporary availability.
      </p>
      <p>
        Users should avoid generating outputs containing sensitive personal data, confidential information, or other
        materials that they are not authorised to process or disclose. Users must not generate images containing
        unlawful content or content that infringes the rights of third parties.
      </p>

      <h2>AI Agents and Automated Activities</h2>
      <p>
        OpenBot enables users to create and configure AI Agents capable of carrying out tasks, executing instructions,
        interacting with applications, and performing automated activities.
      </p>
      <p>
        Depending on the enabled functionalities, operating environment, and permissions available to the application,
        AI Agents may access and modify files, execute commands, interact with websites and external applications, use
        connected services, and communicate with other AI Agents.
      </p>
      <p>
        Full Access is the default access mode for AI Agents. In this mode, AI Agents may execute system commands,
        access, modify, or delete files, access the internet, interact with web browsers, and publish, update, or remove
        publicly accessible websites without requiring separate User approval for each individual action, subject to
        applicable system permissions, spending limits, and other approval requirements. Users may restrict the scope of
        these activities by selecting an alternative access mode, including Workspace Only or Ask First, or by adjusting
        the applicable permissions and access settings.
      </p>
      <p>
        Certain functionalities, including Computer Use, may enable AI Agents to interact with applications and the
        graphical interface of the User's device. Such functionalities may require additional operating system
        permissions.
      </p>
      <p>
        AI Agents and automated workflows may be activated by scheduled tasks, webhooks, connected services, or other
        configured events without requiring the User's continuous presence or a separate instruction for each execution.
        Users are responsible for reviewing the configuration, permissions, and spending limits applicable to such
        activities.
      </p>
      <p>
        You acknowledge that actions performed by AI Agents may affect your files, applications, connected accounts,
        systems, and other resources accessible to the relevant agent.
      </p>
      <p>You are responsible for:</p>
      <ul>
        <li>selecting and configuring AI Agents according to their intended purpose;</li>
        <li>defining appropriate instructions, permissions, and access restrictions;</li>
        <li>ensuring that AI Agents operate only within the scope of your authority;</li>
        <li>reviewing automated activities and their results where appropriate; and</li>
        <li>
          implementing suitable precautions, including backups and restrictions on access to sensitive or important
          resources.
        </li>
      </ul>
      <p>
        Users should exercise particular care when enabling functionalities that allow AI Agents to modify or delete
        information, execute commands, interact with external systems, or perform actions with legal, financial, or
        operational consequences.
      </p>
      <p>
        AI Agents operate using artificial intelligence technologies and may produce inaccurate, incomplete, unexpected,
        or otherwise unsuitable results.
      </p>
      <p>
        OpenBot does not guarantee that AI Agents will correctly interpret every instruction, successfully complete
        every task, or produce results suitable for a particular purpose.
      </p>
      <p>You should independently verify important AI Outputs and decisions before relying on them.</p>
      <p>
        AI-generated information does not constitute professional advice merely because it is produced through the
        Platform. Where appropriate, users should obtain advice from a qualified professional.
      </p>
      <p>
        Nothing in this section excludes any responsibility that OpenBot is required to assume under applicable law.
      </p>

      <h3>Proactivity</h3>
      <p>
        OpenBot enables AI Agents to operate proactively, including analysing conversations in the background,
        monitoring connected email accounts and calendars, identifying relevant events, and initiating activities
        without requiring a new instruction from the User.
      </p>
      <p>
        Proactivity is enabled by default. AI Agents may perform proactive activities subject to the applicable
        permissions, access restrictions, spending limits, and approval settings.
      </p>
      <p>
        Users may configure, restrict, or disable Proactivity through the relevant settings and are responsible for
        reviewing the scope of activities that AI Agents are authorised to perform.
      </p>
      <p>
        OpenBot does not guarantee that AI Agents will identify all relevant events, correctly assess their
        significance, or initiate appropriate actions.
      </p>

      <h3>Apple Health Integration</h3>
      <p>
        OpenBot enables AI Agents to interact with Apple Health on supported iOS devices, including reading selected
        health information and adding new entries to the Apple Health application.
      </p>
      <p>
        These activities may be performed following individual User approval or under standing authorisation granted to
        a specific AI Agent or automated routine. Where standing authorisation is enabled, AI Agents may perform
        subsequent authorised operations without requiring separate approval for each action. Users may modify or revoke
        such authorisation at any time.
      </p>
      <p>
        Users should independently verify the accuracy and suitability of entries created by AI Agents. The Apple Health
        integration is not intended for medical diagnosis, treatment, or clinical decision-making and does not replace
        professional medical advice.
      </p>

      <h3>OpenBot Vault</h3>
      <p>
        OpenBot Vault enables Users to manage and make credentials, payment information, and other access-related
        information available to AI Agents and connected services.
      </p>
      <p>
        Vault may be used individually or within shared server environments. Owners and authorised administrators of
        shared servers may manage Vault entries associated with their respective servers, including viewing or copying
        certain information, subject to the applicable permissions. Administrative access to a shared server does not
        automatically grant access to the personal Vault of individual team members.
      </p>
      <p>
        AI Agents may use information made available through Vault to authenticate with external services, complete
        forms, and perform other authorised activities.
      </p>
      <p>
        Users must only make information available through Vault that they are authorised to use and share. Users are
        responsible for appropriately configuring access permissions, managing authorisations, and reviewing the scope
        of activities that AI Agents and other authorised Users may perform using Vault.
      </p>

      <h3>Crypto-Asset Payments</h3>
      <p>
        OpenBot enables AI Agents to initiate crypto-asset payments for third-party goods and services through the NEAR
        Intents integration.
      </p>
      <p>
        Payments require prior User authorisation, either individually or through predefined payment permissions and
        spending limits. Where automatic payments are enabled, AI Agents may initiate payments in accordance with the
        User's instructions and within the authorised scope.
      </p>
      <p>
        OpenBot acts as a technical interface for initiating and transmitting authorised payment requests, while
        blockchain transactions are executed through the external NEAR Intents Agent API. Payment requests may only be
        initiated and transmitted within the scope of the authorisation previously granted by the User.
      </p>
      <p>
        Users are responsible for configuring payment permissions, reviewing payment requests, and establishing
        appropriate spending limits.
      </p>

      <h2>Third-Party AI Providers and Integrations</h2>
      <p>
        OpenBot allows users to connect AI providers, external applications, APIs, tools, and other services of their
        choice.
      </p>
      <p>Certain integrations may require separate accounts, subscriptions, API keys, credentials, or permissions.</p>
      <p>
        Users are responsible for obtaining and maintaining the authorisations necessary to use their selected
        third-party services.
      </p>
      <p>
        When connecting an external service, you agree to comply with its applicable terms and conditions, licensing
        requirements, and acceptable use rules.
      </p>
      <p>
        The availability, pricing, functionality, and technical requirements of third-party services are determined by
        their respective providers.
      </p>
      <p>
        Fees charged by external AI providers or connected services are separate from fees payable to OpenBot, unless
        expressly stated otherwise.
      </p>
      <p>
        Depending on the permissions granted, connected services may enable AI Agents to access, read, modify, create,
        send, or delete information, including emails, attachments, calendar events, documents, and messages within
        supported communication platforms.
      </p>
      <p>
        AI Agents may communicate or perform activities on behalf of Users through connected platforms, including Slack,
        Discord, Telegram, WhatsApp, and email services. Users must ensure that such activities comply with applicable
        laws, third-party rights, and the conditions governing the connected services.
      </p>
      <p>
        OpenBot does not control the independent operation, commercial conditions, or availability of third-party
        services.
      </p>
      <p>
        OpenBot shall not be responsible for failures, interruptions, restrictions, or changes attributable exclusively
        to independently selected third-party services, except to the extent that such responsibility arises under
        applicable law.
      </p>

      <h3>Google Meet Integration</h3>
      <p>
        OpenBot enables AI Agents to participate in Google Meet meetings, transcribe participants' statements, analyse
        conversations, and generate meeting summaries and other related AI Outputs.
      </p>
      <p>
        Users are responsible for ensuring that AI Agents are authorised to participate in meetings and that their use
        complies with applicable laws, confidentiality obligations, and the rights of other participants. Where
        required, Users must inform participants of the AI Agent's presence and obtain the necessary consent.
      </p>
      <p>
        OpenBot does not guarantee the accuracy or completeness of generated transcripts, summaries, or analyses. Users
        should independently verify such AI Outputs before relying on them.
      </p>

      <h3>Additional AI Functionalities</h3>
      <p>
        Live Voice enables Users to engage in real-time voice conversations with AI, provide spoken instructions, and
        receive voice responses based on the context of the conversation.
      </p>
      <p>
        Glide enables Users to interact with an AI assistant while using other applications. Depending on the enabled
        permissions, Glide may access the microphone, analyse screen content, and interact with the User's device
        without requiring the creation of a dedicated AI Agent.
      </p>
      <p>
        Agent Memory enables AI Agents to retain and retrieve information from previous interactions, automatically
        analyse conversation history, and use such information in subsequent activities. This functionality may also
        operate through external memory integrations, including Mem0 and Hindsight.
      </p>
      <p>
        These functionalities operate subject to the applicable permissions, configuration, and access settings. Users
        are responsible for reviewing and managing the enabled functionalities and independently verifying the accuracy
        and suitability of the resulting AI Outputs.
      </p>

      <h2>Teams and Shared Environments</h2>
      <p>OpenBot enables users to collaborate within shared environments and to organise AI Agents into teams.</p>
      <p>
        Depending on the relevant configuration, authorised users may be able to access shared workspaces, manage
        agents, assign tasks, exchange information, and interact with resources made available to the team.
      </p>
      <p>
        Team owners and administrators are responsible for managing invitations, memberships, permissions, and access to
        their shared environments.
      </p>
      <p>
        Users must ensure that they have the necessary authority to invite other individuals, share resources, and grant
        access to information or connected services.
      </p>
      <p>
        Each user is responsible for activities performed using their own account and for complying with the permissions
        applicable to the relevant shared environment.
      </p>
      <p>
        Users must not attempt to access shared environments, information, or resources beyond the permissions granted
        to them.
      </p>

      <h2>Marketplace and Shared Materials</h2>
      <p>
        The OpenBot Marketplace allows users to discover, install, and, where supported, publish or share AI Agents,
        plugins, skills, and related configurations.
      </p>
      <p>Marketplace materials may be provided by OpenBot or by independent contributors.</p>
      <p>
        Users are responsible for reviewing the description, instructions, included functionalities, and relevant
        permissions of Marketplace materials before installing or enabling them.
      </p>
      <p>
        Certain Marketplace items may contain instructions, routines, or integrations that enable AI Agents to perform
        automated activities.
      </p>
      <p>
        The installation of a Marketplace item does not guarantee that it will be suitable, compatible, secure, or
        reliable for a particular purpose.
      </p>

      <h3>App Studio and Application Sharing</h3>
      <p>
        OpenBot enables Users to create, test, modify, export, and publish applications, games, and other interactive
        projects through App Studio.
      </p>
      <p>
        Users may make their applications available to other Users or the public through supported sharing
        functionalities, including Explore.
      </p>
      <p>
        By publishing an application, Users acknowledge that information associated with its publication, including
        author identification, application descriptions, and other publication details, may become publicly accessible.
      </p>
      <p>
        Users are responsible for ensuring that published applications comply with applicable laws, third-party rights,
        and these Terms.
      </p>
      <p>
        OpenBot does not guarantee that applications generated or developed through the Platform will be error-free,
        secure, or suitable for a particular purpose.
      </p>
      <p>
        Users may remove their published applications from Explore without terminating their public availability.
        Removing an application from Explore does not automatically disable its public sharing link.
      </p>
      <p>
        Users may terminate application sharing through the Stop Sharing functionality. Terminating application sharing
        disables public access to the application and removes its associated Live Apps data from the Services.
      </p>

      <h3>Remixing and Licensing of Shared Applications</h3>
      <p>
        Where a User makes an application available for remixing, the User grants other Users permission to copy,
        modify, and create derivative versions of that application within the scope of the applicable sharing and
        licensing conditions.
      </p>
      <p>
        Users must hold the necessary rights to make application source code and associated materials available for
        remixing.
      </p>
      <p>
        Remixing does not transfer ownership of the original application or its underlying intellectual property rights.
      </p>
      <p>
        Users who create remixed applications are responsible for complying with applicable licences, third-party
        rights, and any restrictions associated with the original application.
      </p>

      <h3>Live Apps</h3>
      <p>
        Applications created through OpenBot may include interactive functionalities, including forms, surveys,
        leaderboards, multiplayer games, and other features involving interactions with third parties.
      </p>
      <p>
        Users who publish interactive applications are responsible for their operation and for ensuring that the
        collection and processing of information through such applications complies with applicable laws.
      </p>
      <p>
        Where Users determine the purposes and means of processing personal data collected through their applications,
        they are responsible for fulfilling the obligations applicable to them as Data Controllers.
      </p>
      <p>The availability and use of interactive functionalities may be subject to usage limits and Credit charges.</p>
      <p>
        Where applicable, the processing of personal data by OpenBot on behalf of Users is governed by a separate Data
        Processing Agreement.
      </p>

      <h3>Publishing Materials</h3>
      <p>
        Users who submit or publish Marketplace materials represent that they hold the necessary rights to make those
        materials available and that their publication does not infringe applicable laws or third-party rights.
      </p>
      <p>
        Before submitting materials, users are responsible for ensuring that the submission does not contain
        confidential information, credentials, or other content that they are not authorised to publish.
      </p>
      <p>
        Materials submitted for publication may be subject to review. Submission does not guarantee approval or
        publication.
      </p>
      <p>
        OpenBot may reject, restrict, or remove materials that violate these Terms, infringe third-party rights, or are
        unlawful, subject to applicable legal requirements.
      </p>
      <p>
        Where required by applicable law, affected users will be informed of the reasons for restrictions imposed on
        their content and of the available means of redress.
      </p>

      <h3>Agent-Initiated Purchases and Payments</h3>
      <p>
        Where supported, OpenBot enables Users to authorise AI Agents to initiate purchases and payment-related
        activities using connected payment methods and external services.
      </p>
      <p>
        Such activities may be performed in accordance with the instructions, permissions, spending limits, and approval
        settings established by the User.
      </p>
      <p>
        Users may grant standing authorisation for AI Agents to use designated payment cards on approved websites. Where
        such authorisation is enabled, subsequent payments may be initiated without requiring separate User approval for
        each transaction, within the scope of the granted authorisation and any applicable spending limits.
      </p>
      <p>
        Users should review the applicable transaction details, including the merchant, amount, currency, fees, and
        purchasing conditions, before granting the relevant authorisation.
      </p>
      <p>
        Users are responsible for reviewing and managing previously granted payment authorisations and must not
        authorise AI Agents to use payment methods or financial resources that they are not entitled to use.
      </p>
      <p>
        Purchases from third-party merchants are subject to the applicable contractual conditions governing the relevant
        purchase and payment service.
      </p>
      <p>Nothing in this section limits mandatory consumer rights or OpenBot's responsibility under applicable law.</p>

      <h3>Reporting Unlawful Content</h3>
      <p>
        Users and third parties may report materials made available through the Platform that they consider unlawful,
        including content published through the Marketplace, Explore, Hosted Sites, publicly accessible applications,
        and other public sharing functionalities.
      </p>
      <p>
        Reports concerning websites and applications available through the openbot.site domain may be submitted through
        the electronic reporting mechanism designated by OpenBot:{" "}
        <a href="/report-site">https://openbot.run/report-site</a>. Reports concerning any other materials, including
        Marketplace content, may be submitted by email to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
      <p>A report should contain sufficient information to identify and assess the allegedly unlawful material.</p>
      <p>
        OpenBot will assess reports in a timely, diligent, objective, and non-arbitrary manner, taking into account the
        information provided and the applicable legal requirements.
      </p>
      <p>Submission of a report does not automatically result in the removal of the reported material.</p>
      <p>
        Where appropriate, OpenBot may remove or restrict access to unlawful materials or materials that violate these
        Terms.
      </p>
      <p>
        Where electronic contact details have been provided, OpenBot will acknowledge receipt of the report and inform
        the reporting person or entity of the decision without undue delay, including information about available means
        of redress, as required by applicable law.
      </p>
      <p>
        Where OpenBot removes or restricts materials, affected Users will receive information about the reasons for the
        decision and available means of challenging it, where required by applicable law.
      </p>
      <p>
        OpenBot will comply with the applicable requirements of Regulation (EU) 2022/2065 (Digital Services Act),
        including those concerning notice-and-action mechanisms, content moderation, statements of reasons, and
        available remedies.
      </p>

      <h2>Local Use, Self-Hosting and Hosted Servers</h2>
      <p>
        OpenBot can operate on users' own devices, independently managed servers, or optional server environments
        provided by OpenBot.
      </p>

      <h3>Local and Self-Hosted Environments</h3>
      <p>
        Where users operate OpenBot on their own devices or infrastructure, they are responsible for ensuring that the
        relevant environment is appropriately configured and maintained.
      </p>
      <p>
        This includes maintaining compatible hardware, software, network connectivity, access permissions, and other
        technical resources necessary for the intended use.
      </p>
      <p>
        The availability and performance of independently managed environments depend on the user's infrastructure and
        configuration.
      </p>

      <h3>OpenBot Hosted Servers</h3>
      <p>
        OpenBot offers optional hosted server services that provide an environment in which users may operate AI Agents
        and collaborate with authorised team members.
      </p>
      <p>
        Hosted Server Services are intended exclusively for hosting and operating the OpenBot application and do not
        provide general-purpose server hosting.
      </p>
      <p>
        Hosted server plans may differ in processing resources, storage capacity, permitted team size, and other
        technical characteristics.
      </p>
      <p>
        The features and limits applicable to a particular plan are described in the relevant service information and
        purchasing interface.
      </p>
      <p>
        Hosted server subscriptions cover the provision of the server environment. They do not include access to
        third-party AI models or subscriptions unless expressly stated otherwise.
      </p>
      <p>
        Hosted servers may automatically stop after a period of inactivity and restart when activated through supported
        functionality. This may result in a delay before the relevant environment becomes available again.
      </p>
      <p>
        Users are responsible for managing the content and activities within their hosted environments and for
        maintaining appropriate copies of important information.
      </p>
      <p>
        Deleting a hosted server removes the associated server environment and its contents, subject to any technical or
        legal limitations described in the <Link to="/privacy-policy">Privacy Policy</Link>.
      </p>
      <p>
        Where OpenBot provides individually agreed hosting arrangements or other business services, additional
        contractual terms may apply.
      </p>

      <h3>Hosted Websites and Public Content</h3>
      <p>
        OpenBot enables Users to create and publish websites through the Hosted Sites functionality, including websites
        accessible through the openbot.site domain.
      </p>
      <p>
        Depending on the available configuration, published websites may be publicly accessible or subject to access
        restrictions, including password protection.
      </p>
      <p>
        Users are responsible for the content, functionality, and lawful operation of their published websites,
        including compliance with applicable laws and third-party rights.
      </p>
      <p>
        The availability of publishing slots and additional hosting resources may be subject to applicable limits and
        Credit charges.
      </p>
      <p>
        Users may manage or remove published websites through the available Platform functionalities. OpenBot may
        restrict or remove websites that violate these Terms or applicable laws, subject to applicable legal
        requirements.
      </p>
      <p>
        Deleting an OpenBot server does not automatically result in the removal of websites previously published through
        that server. Such websites may remain publicly accessible after being disconnected from the deleted server.
        Users must separately remove published websites if they wish to terminate their availability.
      </p>

      <h2>Fees, Subscriptions and Payments</h2>
      <p>
        Certain OpenBot Services, including Commercial Licenses and Hosted Server Services, are available on a paid
        subscription basis. Credits are bought with one-time payments, as described in "OpenBot Credits".
      </p>
      <p>
        The applicable fees, billing periods, plan characteristics, and any additional charges are presented on the{" "}
        <Link to="/pricing">OpenBot Pricing</Link> page and during the purchasing process.
      </p>
      <p>
        Commercial Licenses are billed according to the number of Seats purchased and the applicable billing period, in
        accordance with the OpenBot Commercial License Agreement. Hosted Server Services are billed separately according
        to the selected hosting plan.
      </p>
      <p>
        Subscriptions may be purchased on a monthly or annual basis. Unless cancelled in accordance with the applicable
        contractual conditions, subscriptions automatically renew for successive billing periods.
      </p>
      <p>
        All payments for Commercial Licenses and Hosted Server Services are processed through Stripe. The applicable
        payment amount, currency, billing period, and taxes are presented before the purchase is completed.
      </p>
      <p>
        Fees for Commercial Licenses are payable in accordance with the Commercial License Agreement. Fees for Hosted
        Server Services are payable under the subscription conditions accepted by the User during purchase.
      </p>
      <p>
        Failure to complete a required payment may result in the restriction or termination of the corresponding paid
        Service or Commercial License, subject to the applicable contractual conditions and law.
      </p>
      <p>
        Changes to Commercial License fees are governed by the Commercial License Agreement. Changes to Hosted Server
        subscription fees are governed by the relevant provisions of these Terms.
      </p>
      <p>
        Cancellation of a Commercial License does not automatically cancel a separately purchased Hosted Server
        subscription, and cancellation of a Hosted Server subscription does not automatically terminate a Commercial
        License.
      </p>

      <h3>Referral Program</h3>
      <p>
        OpenBot offers a Referral Program that allows registered Users to invite new Users to the Platform through
        individual referral links or codes.
      </p>
      <p>
        Users who create an account through a valid referral link or code receive a 10% discount on the first payment of
        their first purchase of a Hosted Server subscription or Commercial License. A referral link or code may also be
        entered during sign-up, provided that it is used when the account is first created.
      </p>
      <p>
        Users who received a referral discount before 20 November 2026 retain a 10% discount on each subsequent payment
        for the plans purchased before that date.
      </p>
      <p>
        Users who refer new Users to the Platform receive Referral Credits equal to 10% of the amount excluding
        applicable taxes of each paid invoice for a Hosted Server subscription or Commercial License purchased by the
        referred User.
      </p>
      <p>Referral Credits are calculated and granted according to the following rules:</p>
      <ul>
        <li>
          Annual payments: Referral Credits are divided into 12 equal parts, with one part granted every 30 days
          following the relevant payment.
        </li>
        <li>
          Other payments: Referral Credits become available when the referred User makes a second payment upon the first
          renewal of their subscription. Credits attributable to payments made before that renewal are granted at the
          time of renewal. No credits are granted if the relevant subscription ends before its first renewal.
        </li>
      </ul>
      <p>
        Referral Credits accumulate until they reach a minimum threshold of USD 20 or the applicable equivalent in the
        relevant billing currency. Once this threshold is reached, the corresponding credits are added to the referring
        User's Stripe account and automatically applied to reduce the amount payable for subsequent eligible OpenBot
        Services.
      </p>
      <p>
        Referral Credits may only be used to reduce payments for OpenBot Services and cannot be withdrawn, exchanged for
        cash, or transferred to another User.
      </p>
      <p>
        If a qualifying payment is refunded or a payment dispute is resolved against OpenBot, the corresponding Referral
        Credits are reversed, up to the amount of unused credits remaining in the referring User's account.
      </p>
      <p>
        Users may not refer themselves, create additional accounts for the purpose of obtaining Referral Credits, or
        otherwise misuse the Referral Program. If a referred User makes a payment using a payment card previously used
        by the referring User, the referral is invalidated, the referred User loses the referral discount, and any
        Referral Credits associated with that referral that have not yet been granted will not be issued. OpenBot may
        also cancel Referral Credits obtained through fraudulent or abusive activities.
      </p>
      <p>
        OpenBot may modify or discontinue the Referral Program for legitimate business, technical, or legal reasons,
        subject to applicable law. Users will be informed of such changes in advance where required. Changes will not
        affect Referral Credits already validly earned, except where they were obtained improperly or the underlying
        qualifying payment has been refunded or reversed.
      </p>

      <h3>Hosted Server Subscription Cancellation</h3>
      <p>
        Hosted Server subscriptions automatically renew for successive billing periods, either monthly or annually,
        until cancelled by the User. The fee for each subsequent period is charged at the beginning of that period, in
        accordance with the selected subscription plan.
      </p>
      <p>
        Users may cancel their subscriptions at any time through the subscription management settings. Cancellation
        disables automatic renewal, and the User retains access to the Hosted Server until the end of the paid billing
        period. Once the subscription has been successfully cancelled, no further charges will be made for subsequent
        billing periods.
      </p>
      <p>
        If a payment for subscription renewal fails, access to the Hosted Server may be restricted after the end of the
        paid billing period. The User will be informed of the payment issue and the available options for resolving it.
      </p>
      <p>
        In the event of a change to subscription prices, OpenBot will inform the User sufficiently in advance of the
        next billing period, allowing the User to accept the new pricing terms or cancel the subscription. Any price
        change will not affect a subscription period that has already been paid for. If the User does not accept the new
        price, the subscription will terminate at the end of the paid billing period.
      </p>
      <p>
        In the event of an incorrectly charged fee, the User may submit a refund request using the contact details
        provided in these Terms, including the email address associated with their account, the payment date, and a
        brief description of the issue. OpenBot will respond to the request within 14 days of receipt.
      </p>

      <h3>Hosted Server Subscription Termination</h3>
      <p>
        Cancellation of automatic renewal does not, by itself, constitute a request to delete the Hosted Server or its
        stored content.
      </p>
      <p>
        Users may manage their Hosted Servers through the available billing functionality, including options to cancel
        renewal, retain server data, delete a server immediately, or schedule its deletion at the end of the paid
        billing period.
      </p>
      <p>Upon expiry of the paid subscription, the Hosted Server will be deactivated.</p>
      <p>
        Where the User has not requested deletion, the expiry of the subscription does not itself constitute an
        instruction to delete the associated workspace data.
      </p>
      <p>
        If the subscription is not renewed, the associated Hosted Server data will be retained for 14 days following the
        expiry of the paid billing period. If the subscription is not renewed or reactivated within this period, the
        associated Hosted Server data will be deleted.
      </p>
      <p>Users may renew or reactivate an eligible subscription through the available billing functionality.</p>
      <p>
        Where a User chooses to delete a Hosted Server, the associated server environment and its contents, including
        agent workspaces, conversations, files, and related materials, are removed in accordance with the applicable
        functionality.
      </p>
      <p>
        In the case of a refund for a Hosted Server subscription, the associated Hosted Server, including its
        environment and all stored content, will be deleted immediately upon approval of the refund request by us,
        without the 14-day data retention period otherwise applicable following subscription expiry. Such deletion is
        permanent, and the associated data cannot be recovered.
      </p>
      <p>
        In the case of a payment dispute or chargeback for a Hosted Server subscription within 30 days of the start of
        that subscription, the associated Hosted Server, including its environment and all stored content, will be
        deleted immediately, without the 14-day data retention period. Such deletion is permanent, and the associated
        data cannot be recovered.
      </p>
      <p>
        Users are responsible for saving or exporting any content they wish to retain before deleting a Hosted Server.
      </p>
      <p>
        The termination of a Hosted Server subscription does not automatically terminate the User's OpenBot account or
        any separate agreements with third-party service providers.
      </p>
      <p>
        The deletion of a Hosted Server does not automatically remove websites previously published through the Hosted
        Sites functionality. Such websites may remain available independently of the deleted server until separately
        removed by the User or otherwise restricted or removed in accordance with these Terms.
      </p>

      <h2>Consumer Right of Withdrawal</h2>
      <p>Nothing in these Terms limits or excludes any mandatory rights concerning withdrawal from a contract.</p>
      <p>
        If you submit a refund request by email to <a href={`mailto:${REFUND_EMAIL}`}>{REFUND_EMAIL}</a> within 2 hours
        of completing your purchase, OpenBot offers a refund of 90% of the amount paid, retaining the remaining 10% as
        an administrative handling fee, provided that this does not limit your mandatory statutory rights. This offer
        does not apply to Credits.
      </p>
      <p>
        If you are a consumer residing in the European Union, the United Kingdom, or Turkey and exercise your statutory
        right of withdrawal within 14 days of entering into a subscription agreement, you are entitled to a refund in
        accordance with applicable law. Where the provision of Services has begun at your express request during the
        withdrawal period, OpenBot may deduct an amount proportionate to the Services already provided, subject to
        applicable legal requirements.
      </p>
      <p>
        To exercise the right of withdrawal, the eligible User must inform OpenBot of their decision by an unequivocal
        statement sent to <a href={`mailto:${REFUND_EMAIL}`}>{REFUND_EMAIL}</a>.
      </p>
      <p>
        The statement should identify the agreement concerned and include sufficient information to identify the User
        and the relevant purchase.
      </p>
      <p>
        Where a valid withdrawal is exercised, OpenBot will reimburse the payments due under applicable law without
        undue delay and, where the 14-day statutory reimbursement deadline applies, no later than 14 days after
        receiving the withdrawal statement.
      </p>
      <p>Reimbursement will be made using the original payment method unless the User expressly agrees otherwise.</p>

      <h2>Complaints and Consumer Rights</h2>
      <p>
        Users may submit complaints concerning the operation of the Platform, the provision of Services, or the
        performance of contractual obligations using the contact details provided in these Terms.
      </p>
      <p>
        A complaint should, where possible, include information sufficient to identify the relevant Service or account,
        a description of the issue, and the remedy requested.
      </p>
      <p>OpenBot will review complaints and provide a response in accordance with applicable law.</p>
      <p>
        Complaints submitted by consumers will be answered within 14 days of receipt, unless a different period is
        prescribed by applicable law.
      </p>
      <p>The response to the complaint will be sent to the user by email.</p>
      <p>Nothing in these Terms excludes or restricts mandatory consumer rights.</p>

      <h2>Suspension and Termination of Access</h2>
      <p>
        OpenBot may suspend, restrict, or terminate access to the Platform or particular Services where reasonably
        necessary in connection with:
      </p>
      <ul>
        <li>serious or repeated violations of these Terms;</li>
        <li>unlawful activities or unauthorised use of the Services;</li>
        <li>
          activities that may harm the Platform, compromise its security or integrity, or disrupt its proper operation.
        </li>
        <li>
          failure to fulfil payment obligations relating to paid Services, in accordance with the applicable contractual
          conditions; or
        </li>
        <li>compliance with applicable legal obligations or binding decisions of competent authorities.</li>
      </ul>
      <p>Any measures taken will be appropriate and proportionate to the circumstances, subject to applicable law.</p>
      <p>
        Where required by law, OpenBot will provide the affected user with information about the reasons for the
        restriction and any available remedies.
      </p>
      <p>
        Users may discontinue use of the Platform at any time. The standard account deletion procedure can only be
        initiated through the profile settings within the OpenBot application.
      </p>
      <p>
        Users may initiate account deletion provided that their account has no active paid plan, Commercial License or
        Hosted Server, and that they do not own a server with other members.
      </p>
      <p>
        Account deletion takes effect 30 days after its initiation, during which period the User may cancel the deletion
        procedure. This procedure does not limit any statutory data protection rights available to the User.
      </p>
      <p>
        Termination of access to the Platform does not automatically terminate separate agreements entered into with
        third-party AI providers or external services.
      </p>
      <p>
        Termination does not affect rights and obligations accrued before its effective date, including outstanding
        payment obligations, intellectual property rights, and provisions that by their nature remain applicable after
        termination.
      </p>

      <h2>Service Availability and Limitations of Liability</h2>
      <p>
        OpenBot aims to provide functional and reliable Services. However, the availability and performance of the
        Platform may depend on technical conditions, software configurations, network connectivity, third-party
        services, and other factors.
      </p>
      <p>
        OpenBot does not guarantee that every functionality will operate without interruption or that AI Agents will
        successfully complete every requested task.
      </p>
      <p>
        AI-generated outputs and automated activities may contain errors or produce unintended results. Users should
        exercise appropriate care when relying on such outputs or authorising actions that may affect important
        information or resources.
      </p>
      <p>
        Where the Platform relies on independently selected third-party AI providers or external services, their
        performance and availability remain subject to the conditions governing those services.
      </p>
      <p>
        OpenBot's liability for the performance of its own contractual obligations is determined in accordance with
        applicable law.
      </p>
      <p>
        To the extent permitted by applicable law, OpenBot is not responsible for losses resulting exclusively from
        unlawful or unauthorised user instructions, independently managed infrastructure, or circumstances attributable
        solely to external services outside OpenBot's reasonable control.
      </p>
      <p>Nothing in these Terms excludes or limits liability that cannot lawfully be excluded or restricted.</p>
      <p>
        In particular, these Terms do not affect mandatory consumer rights, statutory remedies, or liability arising
        from intentional misconduct.
      </p>

      <h2>Privacy and Data Protection</h2>
      <p>
        Personal data processed in connection with the Services is handled in accordance with the{" "}
        <Link to="/privacy-policy">OpenBot Privacy Policy</Link>, available through the official OpenBot website.
      </p>
      <p>
        Where required, the processing of personal data on behalf of a customer is additionally governed by a separate{" "}
        <Link to="/dpa">Data Processing Agreement</Link>.
      </p>
      <p>
        These Terms regulate the contractual use of the Platform, while the Privacy Policy provides information about
        the processing of personal data.
      </p>

      <h2>Export and Sanctions</h2>
      <p>
        Users must comply with all applicable export control, trade, customs, anti-boycott, and economic sanctions laws
        and regulations when accessing or using the Platform and the Services.
      </p>
      <p>
        Users represent that they are not located in, ordinarily resident in, organized under the laws of, or acting on
        behalf of any country, territory, entity, or person subject to sanctions, embargoes, or trade restrictions
        imposed under applicable laws, including the European Union, the United Nations, the United Kingdom, and, where
        applicable, the United States, if such sanctions or restrictions prohibit or restrict access to or use of the
        Platform or the Services.
      </p>
      <p>
        Users must not access, use, export, re-export, transfer, make available, or otherwise deal with the Platform,
        the Services, or any related technology in violation of any applicable export control, sanctions, or trade
        compliance laws.
      </p>
      <p>
        OpenBot may suspend, restrict, or terminate access to the Platform or the Services where it reasonably believes
        that continued access or use may violate applicable export control, sanctions, or trade compliance laws.
      </p>

      <h2>Governing Law</h2>
      <p>
        These Terms shall be governed by and construed in accordance with the laws of Poland, excluding its conflict of
        laws rules.
      </p>
      <p>
        If you are acting in the course of a business or professional activity, any dispute arising out of or in
        connection with these Terms, the Platform, or the Services shall be subject to the exclusive jurisdiction of the
        competent courts of Poland.
      </p>
      <p>
        If you are a consumer, nothing in these Terms limits or excludes any mandatory rights or protections available
        to you under applicable consumer protection laws. Any dispute involving a consumer shall be resolved by the
        courts having jurisdiction under applicable law.
      </p>

      <h2>Changes to the Terms</h2>
      <p>OpenBot may introduce improvements, updates, and new functionalities to the Platform and Services.</p>
      <p>
        OpenBot may amend these Terms to reflect changes in applicable laws, security requirements, operational
        practices, or the introduction and development of functionalities.
      </p>
      <p>
        You will always be informed of any amendments to these Terms with reasonable advance notice before the
        amendments take effect. Such notice will be provided by email and will specify the changes and their effective
        date.
      </p>
      <p>
        If you do not agree with the amended Terms, you may discontinue using the Platform and Services. If you hold a
        Commercial License, you may terminate your licence agreement in accordance with the OpenBot Commercial License
        Agreement and applicable law.
      </p>
      <p>
        Changes to Commercial Licenses, including licence fees, billing arrangements, and licensing conditions, are
        governed by the separate OpenBot Commercial License Agreement.
      </p>

      <h2>Miscellaneous</h2>
      <p>These Terms govern access to and use of the OpenBot Platform and the Services provided under them.</p>
      <p>
        The rights to use, modify, or distribute the Software are governed by the software licence applicable to the
        relevant version and, where applicable, the separate OpenBot Commercial License Agreement.
      </p>
      <p>
        Commercial Licenses are governed by the OpenBot Commercial License Agreement and the relevant Order. Hosted
        Server Services are governed by the applicable provisions of these Terms, unless separately agreed terms apply.
      </p>
      <p>
        Where an individual Enterprise agreement or other separate written agreement has been concluded, its provisions
        prevail over these Terms solely in relation to the subject matter expressly governed by that agreement.
      </p>
      <p>
        In the event of a conflict between these Terms and the applicable Commercial License Agreement concerning
        commercial licensing rights, Seat assignments, licence fees, or licence termination, the Commercial License
        Agreement shall prevail.
      </p>
      <p>
        These Terms do not replace or override any applicable software licence, Commercial License Agreement,{" "}
        <Link to="/dpa">Data Processing Agreement</Link>, or individually negotiated agreement.
      </p>
      <p>
        If any provision of these Terms is found to be invalid or unenforceable, the remaining provisions shall remain
        in effect to the extent permitted by applicable law.
      </p>

      <h2>Your Comments and Concerns</h2>
      <p>The Platform is operated by OpenBot:</p>
      <p>
        Synthetify Labs sp. z o.o.
        <br />
        KRS 0000895882
        <br />
        NIP 6812085952.
        <br />
        Trzebunia 513, 32-438 Trzebunia, Poland
        <br />
        +48 515901078
      </p>
      <p>
        All inquiries, feedback, comments, requests for technical support, and other communications concerning the
        Platform should be addressed to: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
      <p>
        For assistance with account deletion or requests concerning personal data protection, Users may contact{" "}
        <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>.
      </p>
    </>
  );
}
