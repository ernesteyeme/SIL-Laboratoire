import type { Role, TrainingStep } from '@lims/shared';

export interface QuizQuestion {
  question: string;
  options: string[];
  /** Index de la bonne réponse dans `options` ; jamais envoyé au navigateur. */
  answer: number;
  /** Explication montrée une fois la leçon réussie. */
  why: string;
}

export interface TrainingLesson {
  id: string;
  /** À augmenter quand le contenu change au point de devoir refaire la leçon. */
  version: number;
  title: string;
  minutes: number;
  /** null = tous les rôles */
  roles: Role[] | null;
  steps: TrainingStep[];
  warning: string;
  /** Exercice pratique, sur le serveur d'essai */
  practice: string;
  link?: { to: string; label: string };
  quiz: QuizQuestion[];
}

const q = (question: string, options: string[], answer: number, why: string): QuizQuestion => ({ question, options, answer, why });

/** Leçons de formation, dans l'ordre du parcours. Même contenu que le guide de l'utilisateur et les procédures. */
export const TRAINING_LESSONS: TrainingLesson[] = [
  {
    id: 'bases',
    version: 1,
    title: 'Compte, sécurité et confidentialité',
    minutes: 15,
    roles: null,
    steps: [
      { title: 'Se connecter', items: ['Ouvrez l’adresse de SmartLIS dans Chrome, Edge ou Firefox, puis saisissez votre identifiant et votre mot de passe.', 'À la première connexion, remplacez le mot de passe temporaire : 10 caractères au moins, avec majuscule, minuscule, chiffre et caractère spécial.', 'Après plusieurs mots de passe faux, le compte se bloque un moment. L’administrateur peut le déverrouiller.'] },
      { title: 'Protéger son compte', items: ['Un compte appartient à une seule personne. Chaque action est inscrite à votre nom dans la piste d’audit.', 'Ne donnez jamais votre mot de passe, même à l’administrateur.', 'Déconnectez-vous dès que vous quittez le poste, même pour quelques minutes.'] },
      { title: 'Protéger les patients', items: ['Pour la charge virale et l’EID, le bon et la liste de transmission portent le code du patient, jamais son nom.', 'N’envoyez jamais un résultat ou une capture nominative par messagerie personnelle.', 'Rien ne se supprime : on annule, on désactive ou on corrige, avec un motif clair.'] },
    ],
    warning: 'Si quelqu’un connaît votre mot de passe, changez-le tout de suite et prévenez l’administrateur.',
    practice: 'Connectez-vous avec le compte d’essai, changez le mot de passe avec la clé en haut à droite, puis déconnectez-vous.',
    quiz: [
      q('Un collègue a oublié son mot de passe et veut saisir une demande urgente avec votre compte. Que faites-vous ?', ['Vous lui prêtez votre compte pour cette demande', 'Vous saisissez la demande vous-même et il fait réinitialiser son compte', 'Vous lui donnez le mot de passe, puis vous le changez'], 1, 'Toute action faite avec votre compte est inscrite à votre nom.'),
      q('Vous quittez votre poste cinq minutes. Que faites-vous ?', ['Vous vous déconnectez', 'Vous réduisez la fenêtre', 'Rien : la déconnexion automatique suffit'], 0, 'La déconnexion automatique est une sécurité de plus, pas une habitude de travail.'),
      q('L’administrateur vous demande votre mot de passe pour vous dépanner.', ['Vous le lui donnez, il en a le droit', 'Vous l’écrivez sur un papier fermé', 'Vous refusez : il peut réinitialiser le compte sans le connaître'], 2, 'Personne n’a besoin de connaître votre mot de passe.'),
      q('Quelle information identifie le patient sur un bon de charge virale ?', ['Son nom et son prénom', 'Son code', 'Son numéro de téléphone'], 1, 'Le nom n’apparaît pas sur les bons de charge virale et d’EID.'),
      q('Vous avez fait une erreur dans un dossier. Que permet SmartLIS ?', ['Supprimer la ligne sans trace', 'Corriger ou annuler avec un motif', 'Effacer la piste d’audit du jour'], 1, 'Les anciennes valeurs restent tracées.'),
    ],
  },
  {
    id: 'mode-degrade',
    version: 1,
    title: 'Travailler quand SmartLIS est arrêté',
    minutes: 15,
    roles: null,
    steps: [
      { title: 'Au moment de la panne', items: ['Prévenez le responsable informatique et notez l’heure, l’écran et le message exact, sans nom de patient.', 'Suivez le délai de la procédure du laboratoire (15 minutes proposées), puis passez au papier. Une urgence n’attend pas.'] },
      { title: 'Sur papier', items: ['Donnez à chaque patient un numéro provisoire et écrivez-le sur le bon et sur chaque tube, avec l’heure de prélèvement.', 'Notez les résultats et le nom de la personne qui les valide dans le cahier de paillasse.', 'Un compte rendu remis pendant la panne porte la mention « PROVISOIRE » et une signature.'] },
      { title: 'À la reprise', items: ['Ressaisissez les urgences d’abord, avec la vraie heure de prélèvement.', 'Comptez les bons papier et les demandes saisies : les deux nombres doivent être égaux.', 'Remplacez chaque compte rendu provisoire par le bon définitif.'] },
    ],
    warning: 'Ne réutilisez jamais un numéro provisoire : deux patients pourraient être confondus.',
    practice: 'Avec votre formateur, remplissez un bon papier avec un numéro provisoire, puis expliquez comment vous le ressaisirez.',
    quiz: [
      q('SmartLIS est arrêté et un patient urgent arrive.', ['Vous attendez le retour du système', 'Vous l’envoyez dans un autre laboratoire', 'Vous travaillez sur papier avec un numéro provisoire'], 2, 'Aucun patient urgent n’attend le retour du système.'),
      q('Où écrivez-vous le numéro provisoire ?', ['Sur le bon et sur chaque tube', 'Sur le bon seulement', 'Dans votre téléphone'], 0, 'Le tube et le bon doivent toujours pouvoir être rapprochés.'),
      q('Quelle heure de prélèvement ressaisissez-vous après la panne ?', ['L’heure de la ressaisie', 'La vraie heure, notée sur le bon', 'L’heure du retour de SmartLIS'], 1, 'Les délais et l’interprétation dépendent de l’heure réelle.'),
      q('Comment savoir que toute la ressaisie est faite ?', ['La liste des demandes n’est plus vide', 'Personne ne réclame de résultat', 'Le nombre de bons papier est égal au nombre de demandes saisies'], 2, 'Le comptage croisé évite d’oublier un patient.'),
      q('Que contient le signalement d’une panne ?', ['L’heure, l’écran, le n° de demande et le message', 'Une capture avec le nom du patient', 'Votre mot de passe, pour gagner du temps'], 0, 'Un signalement ne contient jamais le nom d’un patient ni un mot de passe.'),
    ],
  },
  {
    id: 'patients-demandes',
    version: 1,
    title: 'Patient, demande et prélèvement',
    minutes: 30,
    roles: ['RECEPTION'],
    steps: [
      { title: 'Identifier le patient', items: ['Cherchez toujours le patient avant de créer un dossier : nom, code ou téléphone.', 'Si SmartLIS signale un dossier ressemblant, vérifiez-le avant de continuer.', 'Choisissez la province, la zone de santé, l’ESS et le prescripteur : ils sont repris sur chaque demande.'] },
      { title: 'Enregistrer la demande', items: ['Dans Demandes, cliquez sur « Nouvelle demande », choisissez le patient, la priorité, puis les examens ou un bilan.', 'Pour donner seulement un prix, imprimez une facture proforma : rien n’est enregistré.', 'Contrôlez le récapitulatif avant de cliquer sur « Enregistrer la demande ».'] },
      { title: 'Prélever et étiqueter', items: ['Le prélèvement est enregistré tout seul à l’encaissement complet, ou dès la demande si le laboratoire n’exige pas le paiement avant.', 'Prélevez donc le patient tout de suite, et collez l’étiquette devant lui.', 'Les tubes d’une demande portent le même numéro : le type écrit sur l’étiquette les distingue.'] },
    ],
    warning: 'Ne créez jamais un second dossier pour aller plus vite : l’historique des résultats du patient serait coupé en deux.',
    practice: 'Créez un patient fictif, enregistrez une demande avec NFS et glycémie, imprimez les étiquettes et nommez le tube de chacune.',
    link: { to: '/demandes', label: 'Ouvrir les demandes' },
    quiz: [
      q('Un patient se présente. Quelle est la première action ?', ['Créer un nouveau dossier', 'Rechercher s’il a déjà un dossier', 'Choisir les examens'], 1, 'La recherche évite les doublons.'),
      q('Le patient veut seulement connaître le prix de ses examens.', ['Vous imprimez une facture proforma', 'Vous enregistrez la demande, puis vous l’annulez', 'Vous encaissez un franc'], 0, 'La proforma n’enregistre rien et ne vaut pas reçu.'),
      q('Une demande a deux tubes avec le même numéro. Comment les distinguer ?', ['Par l’heure d’impression', 'On ne peut pas : il faut refaire la demande', 'Par le type de tube écrit sur l’étiquette'], 2, 'Tous les tubes d’une demande partagent le même numéro.'),
      q('Quand collez-vous l’étiquette sur le tube ?', ['Devant le patient, au prélèvement', 'À la fin de la matinée, tous ensemble', 'À l’arrivée au service'], 0, 'C’est la meilleure protection contre une erreur d’identité.'),
      q('Un médecin manque dans la liste des prescripteurs.', ['Vous choisissez un autre médecin', 'Vous l’ajoutez depuis la fiche du patient', 'Vous laissez toujours le champ vide'], 1, 'Le bouton « Ajouter un prescripteur » garde la fiche patient ouverte.'),
    ],
  },
  {
    id: 'caisse',
    version: 1,
    title: 'Caisse et encaissements',
    minutes: 25,
    roles: ['RECEPTION', 'CAISSE'],
    steps: [
      { title: 'Ouvrir', items: ['La réception, le comptable ou l’administrateur saisit le taux du jour. Sans lui, les paiements en dollars sont refusés.', 'Comptez les billets et ouvrez votre caisse avec le fond en CDF et en USD.'] },
      { title: 'Encaisser', items: ['Choisissez la devise et le moyen de paiement, puis saisissez la somme remise. SmartLIS calcule la monnaie.', 'Mobile money, carte et virement : la référence de la transaction est obligatoire.', 'Imprimez le reçu et remettez-le au patient.'] },
      { title: 'Corriger et clôturer', items: ['Seul l’administrateur peut annuler un paiement, tant que la caisse est ouverte.', 'À la clôture, comptez chaque devise, fond compris, et justifiez tout écart.', 'La rétrocession d’un médecin n’est jamais automatique : elle doit lui être accordée avant l’encaissement.'] },
    ],
    warning: 'Une erreur d’encaissement se signale avant la clôture : après, le paiement ne peut plus être annulé.',
    practice: 'Ouvrez une caisse d’essai, encaissez une facture en CDF et une en USD, puis clôturez avec un écart justifié.',
    link: { to: '/caisse', label: 'Ouvrir la caisse' },
    quiz: [
      q('SmartLIS refuse un paiement en dollars. Que vérifiez-vous d’abord ?', ['L’imprimante', 'Le nom du patient', 'Le taux du jour'], 2, 'Sans taux du jour, la conversion est impossible.'),
      q('Que comptez-vous à la clôture ?', ['Toutes les espèces de chaque devise, fond de caisse compris', 'Seulement les billets reçus dans la journée', 'Seulement les francs'], 0, 'L’écart est calculé séparément en CDF et en USD.'),
      q('Vous avez encaissé la mauvaise facture. Que faites-vous ?', ['Vous encaissez une seconde fois', 'Vous prévenez l’administrateur avant la clôture', 'Vous corrigez le lendemain'], 1, 'L’annulation n’est possible que dans une caisse encore ouverte.'),
      q('Que faut-il pour un paiement par mobile money ?', ['La monnaie exacte', 'La signature du médecin', 'La référence de la transaction'], 2, 'La référence permet de retrouver le paiement.'),
      q('Un nouveau médecin envoie ses patients. Reçoit-il une rétrocession ?', ['Non, tant qu’elle ne lui a pas été accordée', 'Oui, au taux par défaut', 'Oui, après dix patients'], 0, 'La rétrocession s’accorde médecin par médecin, pour les paiements futurs.'),
    ],
  },
  {
    id: 'bons-cv-eid',
    version: 1,
    title: 'Saisir un bon de charge virale ou d’EID',
    minutes: 30,
    roles: ['DATA_CLERK'],
    steps: [
      { title: 'Le patient et la demande', items: ['Cherchez le patient par son code ou son nom avant d’en créer un.', 'Dans « Identifiant externe », recopiez le N° TARV (charge virale) ou le code de l’enfant (EID).', 'Enregistrez la demande avec le bon examen.'] },
      { title: 'Le prélèvement', items: ['Cliquez sur « Enregistrer le prélèvement » et tapez la date et l’heure écrites sur le bon, même anciennes.', 'Relisez l’année : SmartLIS refuse une date future, mais ne signale pas une date trop ancienne.'] },
      { title: 'La fiche complémentaire', items: ['Remplissez le partenaire d’appui, le motif, le traitement et le préleveur. Une étiquette signale les champs qui manquent.', 'Le partenaire d’appui est imprimé sur le bon de résultats.', 'Imprimez les étiquettes et collez-les sur le tube ou la carte DBS qui correspond au bon.'] },
    ],
    warning: 'Ne modifiez jamais une date du bon pour qu’elle paraisse plus récente. En cas de doute, demandez au responsable du service.',
    practice: 'Saisissez un bon LNRS-F-049 et un bon LNRS-F-086 fictifs, puis faites relire chaque champ par un collègue.',
    link: { to: '/demandes', label: 'Ouvrir les demandes' },
    quiz: [
      q('Quelle date de prélèvement saisissez-vous ?', ['Celle du jour', 'Celle écrite sur le bon', 'Celle de l’arrivée au laboratoire'], 1, 'La vraie date est nécessaire pour interpréter le résultat.'),
      q('Où recopiez-vous le N° TARV du patient ?', ['Dans « Identifiant externe »', 'Dans le nom du patient', 'Dans le téléphone'], 0, 'Il est aussi exigé pour l’envoi vers VLSM.'),
      q('Un bon indique un prélèvement fait il y a deux mois.', ['Vous mettez la date d’hier', 'Vous jetez le bon', 'Vous saisissez la date écrite'], 2, 'Il n’y a pas de limite d’ancienneté ; le service juge si l’échantillon est analysable.'),
      q('Une information de la fiche complémentaire manque sur le bon.', ['Vous l’inventez pour finir', 'Vous laissez le champ vide et vous la complétez plus tard', 'Vous annulez la demande'], 1, 'La fiche peut être complétée plus tard ; elle ne bloque pas la validation.'),
      q('Pouvez-vous consulter le résultat d’un patient avec ce rôle ?', ['Oui, après la saisie', 'Oui, avec son code', 'Non'], 2, 'Le Data clerk n’a accès ni aux résultats ni aux tarifs.'),
    ],
  },
  {
    id: 'echantillons',
    version: 1,
    title: 'Réceptionner ou refuser un échantillon',
    minutes: 20,
    roles: ['TECHNICIEN', 'BIOLOGISTE'],
    steps: [
      { title: 'Être prévenu', items: ['Une sonnerie et un bouton rouge annoncent les échantillons à réceptionner dans votre service.', 'Après l’ouverture de la page, cliquez une fois pour que le navigateur autorise le son.'] },
      { title: 'Réceptionner', items: ['Scannez l’étiquette, puis comparez l’étiquette, le tube et l’identité affichée.', 'Contrôlez le volume, l’aspect et le délai. Si tout est bon, cliquez sur « Réception conforme ».'] },
      { title: 'Refuser', items: ['Cliquez sur « Non-conformité », choisissez le type et confirmez le refus. L’accueil organise un nouveau prélèvement.', 'L’acceptation sous réserve est réservée au biologiste, avec une justification imprimée sur le bon.', 'Refusez avant de saisir : dès qu’un résultat est saisi, l’échantillon ne peut plus être refusé.'] },
    ],
    warning: 'Un tube sans étiquette ou avec une identité douteuse n’est jamais analysé « en attendant ».',
    practice: 'Réceptionnez un échantillon d’essai conforme, puis refusez-en un autre pour hémolyse et retrouvez-le dans « Refusés à reprélever ».',
    link: { to: '/echantillons', label: 'Ouvrir les échantillons' },
    quiz: [
      q('Le nom sur le tube est différent de celui de l’écran.', ['Vous refusez l’échantillon pour défaut d’identification', 'Vous corrigez le nom sur le tube', 'Vous faites l’analyse et vous prévenez après'], 0, 'Une identité douteuse rend le résultat dangereux.'),
      q('Quand peut-on encore refuser un échantillon ?', ['À tout moment', 'Avant toute saisie de résultat', 'Après la validation seulement'], 1, 'Dès qu’un résultat est saisi, le refus n’est plus possible.'),
      q('Qui peut accepter un échantillon sous réserve ?', ['Tout technicien', 'La réception', 'Le biologiste, avec une justification'], 2, 'La réserve est imprimée avec les résultats.'),
      q('La sonnerie ne marche pas à l’ouverture de la page.', ['Vous cliquez une fois dans la page', 'Vous redémarrez le serveur', 'Vous recréez votre compte'], 0, 'Le navigateur bloque le son avant la première action.'),
      q('Quel numéro porte le tube prélevé après un refus ?', ['Le même numéro', 'Un nouveau numéro', 'Aucun numéro'], 1, 'Le tube de remplacement a sa propre étiquette.'),
    ],
  },
  {
    id: 'resultats',
    version: 1,
    title: 'Saisir et valider les résultats',
    minutes: 30,
    roles: ['TECHNICIEN', 'BIOLOGISTE'],
    steps: [
      { title: 'Saisir', items: ['Dans Paillasses, onglet « À saisir », les urgences viennent en premier et les retards sont en rouge.', 'Tapez les valeurs, choisissez l’appareil s’il est proposé, puis enregistrez.', 'Une valeur envoyée par un automate est relue comme une valeur saisie à la main.'] },
      { title: 'Lire les signes', items: ['↑ ou ↓ : hors de l’intervalle de référence. ↑↑ ou ↓↓ : valeur critique. * : résultat qualitatif anormal.', 'Comparez toujours avec l’antériorité, le sexe, l’âge et le contexte.'] },
      { title: 'Valider', items: ['Il y a une seule validation, faite par un technicien ou un biologiste du service.', '« Tout valider » demande de relire chaque ligne : décochez ce qui doit attendre.', 'La validation est refusée si un résultat manque ou si le dernier contrôle qualité est rejeté.'] },
    ],
    warning: 'La validation engage votre nom. Ne validez jamais une valeur que vous n’avez pas relue.',
    practice: 'Saisissez une NFS d’essai avec une hémoglobine basse, expliquez le signe affiché, puis validez.',
    link: { to: '/paillasses', label: 'Ouvrir les paillasses' },
    quiz: [
      q('Que signifie ↓↓ à côté d’une valeur ?', ['Légèrement basse', 'Critique basse', 'Contrôle qualité rejeté'], 1, 'Une valeur critique doit être communiquée sans attendre.'),
      q('Un automate a envoyé la valeur. Est-elle validée ?', ['Oui, automatiquement', 'Oui, si elle est normale', 'Non, une personne doit la relire et la valider'], 2, 'SmartLIS ne valide jamais seul.'),
      q('La validation est refusée alors que tout est saisi. Quelle cause cherchez-vous ?', ['Le dernier contrôle qualité rejeté', 'Un patient trop âgé', 'La caisse fermée'], 0, 'Une série rejetée bloque la validation du paramètre.'),
      q('Dans « Tout valider », une ligne vous paraît douteuse.', ['Vous validez tout et vous corrigerez', 'Vous décochez cette ligne et vous la contrôlez', 'Vous fermez SmartLIS'], 1, 'Chaque ligne doit être relue.'),
      q('Combien de validations faut-il pour rendre un résultat ?', ['Une', 'Deux', 'Trois'], 0, 'Il n’y a qu’une étape de validation.'),
    ],
  },
  {
    id: 'critiques-corrections',
    version: 1,
    title: 'Valeurs critiques et corrections',
    minutes: 20,
    roles: ['TECHNICIEN', 'BIOLOGISTE'],
    steps: [
      { title: 'Communiquer', items: ['Contrôlez l’échantillon et le résultat, puis téléphonez au prescripteur sans attendre le bon.', 'Demandez à l’interlocuteur de répéter le patient, l’examen, la valeur et l’unité.'] },
      { title: 'Tracer', items: ['Cliquez aussitôt sur « Tracer la communication » : personne prévenue et moyen.', 'SmartLIS enregistre l’heure de la saisie. Si vous tracez plus tard, écrivez la vraie heure de l’appel dans la note.', 'La validation n’est pas bloquée si vous oubliez : vérifiez les alertes ouvertes avant de partir.'] },
      { title: 'Corriger un résultat validé', items: ['Cliquez sur « Corriger », donnez le motif, corrigez et validez de nouveau.', 'Prévenez le prescripteur si la correction peut changer le traitement.', 'Récupérez l’ancien bon et écrivez « RECTIFICATIF, annule et remplace » avec la date et le motif sur le nouveau.'] },
    ],
    warning: 'Une valeur critique communiquée sans être répétée par l’interlocuteur peut être mal comprise.',
    practice: 'Avec un collègue au téléphone, annoncez une hémoglobine critique fictive, faites-la répéter, puis tracez l’appel.',
    link: { to: '/paillasses', label: 'Ouvrir les paillasses' },
    quiz: [
      q('Quand communiquez-vous une valeur critique ?', ['Tout de suite, dès qu’elle est contrôlée', 'Avec le bon imprimé, le lendemain', 'Seulement si le patient la demande'], 0, 'Le prescripteur doit pouvoir agir immédiatement.'),
      q('Pourquoi faire répéter la valeur ?', ['Pour gagner du temps', 'Parce que SmartLIS l’exige pour valider', 'Pour s’assurer qu’elle a été bien comprise'], 2, 'La relecture évite les erreurs de transmission.'),
      q('Vous tracez l’appel une heure après l’avoir passé.', ['Vous ne notez rien', 'Vous écrivez la vraie heure dans la note', 'Vous changez l’heure du poste'], 1, 'L’heure enregistrée est celle de la saisie.'),
      q('Un résultat validé et remis est faux.', ['Vous corrigez avec un motif, vous prévenez et vous remplacez le bon', 'Vous réimprimez l’ancien bon', 'Vous attendez la prochaine visite'], 0, 'Tous ceux qui ont reçu l’ancien résultat doivent être prévenus.'),
      q('Que devient l’ancienne valeur après une correction ?', ['Elle est effacée', 'Elle reste archivée avec le motif', 'Elle part dans un autre dossier patient'], 1, 'La traçabilité est complète.'),
    ],
  },
  {
    id: 'remise-resultats',
    version: 1,
    title: 'Remettre les résultats',
    minutes: 15,
    roles: ['RECEPTION', 'TECHNICIEN', 'BIOLOGISTE'],
    steps: [
      { title: 'Avant la remise', items: ['Vérifiez que la demande est « Validée ». Un résultat non validé n’est jamais annoncé.', 'Imprimez, relisez, faites signer et cacheter le bon.', 'Un bon « Résultats partiels » liste les examens encore en cours.'] },
      { title: 'Au moment de la remise', items: ['Contrôlez l’identité de la personne avec son reçu et une pièce, ou ses nom, prénom et date de naissance.', 'Faites signer le registre : SmartLIS trace l’impression, pas la remise.', 'Ne commentez pas le résultat : orientez le patient vers le prescripteur.'] },
      { title: 'VIH, charge virale et EID', items: ['La charge virale et l’EID portent un code : relisez-le avec le patient ou le bordereau.', 'Le bon du test rapide VIH porte le nom : remise en main propre, sous enveloppe.', 'Aucun résultat n’est donné au patient par téléphone, SMS ou WhatsApp.'] },
    ],
    warning: 'Un résultat remis à la mauvaise personne se déclare le jour même au responsable qualité.',
    practice: 'Jouez la scène avec un collègue : contrôle d’identité, relecture discrète, signature du registre et remise.',
    link: { to: '/demandes', label: 'Ouvrir les demandes' },
    quiz: [
      q('Un patient demande son résultat par téléphone.', ['Vous le lui lisez', 'Vous l’invitez à passer au laboratoire', 'Vous l’envoyez par WhatsApp'], 1, 'On ne peut pas vérifier l’identité au téléphone.'),
      q('Un examen est saisi mais pas validé. Le patient insiste.', ['Vous lui expliquez que le résultat n’est pas encore disponible', 'Vous lui donnez la valeur à l’oral', 'Vous imprimez l’écran'], 0, 'Seul un résultat validé peut être remis.'),
      q('Le patient demande si son résultat est grave.', ['Vous donnez votre avis', 'Vous comparez avec un autre patient', 'Vous l’orientez vers son prescripteur'], 2, 'L’interprétation appartient au prescripteur.'),
      q('Pourquoi faire signer un registre de remise ?', ['Parce que SmartLIS ne trace que l’impression', 'Pour la caisse', 'Pour compter les patients'], 0, 'Le registre est la seule preuve de la remise.'),
      q('Quel bon porte encore le nom du patient ?', ['La charge virale', 'Le test rapide VIH', 'L’EID'], 1, 'Il demande une discrétion particulière.'),
    ],
  },
  {
    id: 'ciq',
    version: 1,
    title: 'Contrôle qualité interne',
    minutes: 25,
    roles: ['TECHNICIEN', 'BIOLOGISTE', 'QUALITE'],
    steps: [
      { title: 'Préparer', items: ['Le biologiste, la qualité ou l’administrateur crée le lot de contrôle, puis la moyenne et l’écart-type cibles.', 'Les cibles viennent de la notice du lot ou du laboratoire, jamais d’un autre lot.'] },
      { title: 'Passer une série', items: ['Passez les contrôles avant les patients et saisissez la valeur de chaque niveau.', 'Acceptée : continuez. Avertissement 1-2s : la série est utilisable, surveillez les suivantes.'] },
      { title: 'Après un rejet', items: ['Une série rejetée bloque la validation du paramètre et ouvre une non-conformité.', 'Cherchez la cause, documentez l’action corrective, puis repassez une série.', 'Le détail de la série montre les patients à réévaluer.'] },
    ],
    warning: 'Repasser le contrôle jusqu’à obtenir une bonne valeur, sans chercher la cause, n’est pas une action corrective.',
    practice: 'Sur un paramètre d’essai de moyenne 100 et d’écart-type 5, saisissez 116, documentez l’action, puis repassez 101.',
    link: { to: '/qualite/ciq', label: 'Ouvrir le contrôle qualité' },
    quiz: [
      q('Moyenne 100, écart-type 5, valeur 116. Quelle décision ?', ['Acceptée', 'Avertissement', 'Rejetée'], 2, 'L’écart est de 3,2 écarts-types : règle 1-3s.'),
      q('Moyenne 100, écart-type 5, première valeur 111. Quelle décision ?', ['Avertissement : la série reste utilisable', 'Rejetée', 'Aucune, il faut un autre lot'], 0, 'L’écart est de 2,2 écarts-types : avertissement 1-2s.'),
      q('Que se passe-t-il pour les patients après un rejet ?', ['Rien', 'La validation du paramètre est bloquée', 'Leurs demandes sont annulées'], 1, 'Elle reprend après une série acceptée.'),
      q('Que faites-vous en premier après un rejet ?', ['Vous cherchez la cause', 'Vous changez la moyenne', 'Vous validez les patients urgents quand même'], 0, 'La cible ne se change jamais pour faire passer une série.'),
      q('D’où viennent la moyenne et l’écart-type ?', ['Du lot précédent', 'De la notice du lot ou des valeurs établies par le laboratoire', 'Du dernier patient'], 1, 'Chaque lot a ses propres cibles.'),
    ],
  },
  {
    id: 'qualite',
    version: 1,
    title: 'Non-conformités, indicateurs et piste d’audit',
    minutes: 25,
    roles: ['QUALITE', 'BIOLOGISTE'],
    steps: [
      { title: 'Traiter une non-conformité', items: ['La déclaration décrit les faits, sans accuser une personne.', 'L’analyse fixe la cause, l’action corrective, un responsable et une échéance.', 'Seul le rôle Qualité vérifie l’efficacité et clôture la fiche.'] },
      { title: 'Suivre', items: ['Le filtre « Actions en retard » montre les échéances dépassées.', 'Les indicateurs donnent les délais, les refus, les valeurs critiques communiquées et les rejets de contrôle.'] },
      { title: 'Vérifier la piste d’audit', items: ['L’administrateur et la qualité voient qui a fait quoi, avec les valeurs avant et après.', 'Lancez régulièrement « Vérifier l’intégrité » et notez l’empreinte dans le registre qualité.'] },
    ],
    warning: 'Clôturer une fiche sans vérifier l’efficacité laisse le problème revenir.',
    practice: 'Déclarez une non-conformité fictive, planifiez une action avec une échéance et retrouvez-la dans la liste.',
    link: { to: '/qualite/non-conformites', label: 'Ouvrir les non-conformités' },
    quiz: [
      q('Quelle déclaration est bien écrite ?', ['« Le technicien est négligent »', '« Tube 2612240005 reçu sans étiquette à 9 h 10 »', '« Problème habituel »'], 1, 'Des faits précis, sans jugement ni nom de patient.'),
      q('Qui peut clôturer une fiche ?', ['Le rôle Qualité', 'Le déclarant', 'Tout le personnel'], 0, 'La clôture suit la vérification de l’efficacité.'),
      q('Que contient un plan d’action ?', ['Une cause seulement', 'Le nom du fautif', 'Une action, un responsable et une échéance'], 2, 'Sans responsable ni échéance, l’action ne se fait pas.'),
      q('À quoi sert « Vérifier l’intégrité » ?', ['À contrôler qu’aucune entrée n’a été modifiée', 'À effacer les anciennes entrées', 'À sauvegarder la base'], 0, 'Les entrées de la piste d’audit sont chaînées.'),
      q('Où voir les actions dont la date est dépassée ?', ['Dans la caisse', 'Dans le filtre « Actions en retard »', 'Dans le catalogue'], 1, 'Regardez cette liste au moins une fois par semaine.'),
    ],
  },
  {
    id: 'dhis2-vlsm',
    version: 1,
    title: 'Envoyer vers DHIS2 et VLSM',
    minutes: 20,
    roles: ['BIOLOGISTE', 'QUALITE'],
    steps: [
      { title: 'Rapport DHIS2', items: ['Choisissez le mois, puis contrôlez les valeurs et la colonne « Écartés ».', 'Lancez toujours la simulation avant l’envoi réel.', 'Sans connexion, un fichier CSV d’import est disponible.'] },
      { title: 'Résultats vers VLSM', items: ['La liste contient les résultats validés de charge virale et d’EID non encore transmis.', 'Complétez l’identifiant externe du patient et la date de prélèvement quand ils manquent.', 'Un résultat corrigé revient dans la liste : renvoyez-le pour mettre à jour VLSM.'] },
      { title: 'Suivre les refus', items: ['Un résultat refusé reste dans la liste avec son motif.', 'Le « Journal des échanges » garde la trace de tous les envois.'] },
    ],
    warning: 'Un envoi informatique ne remplace pas l’appel à la structure pour une EID positive.',
    practice: 'Simulez le rapport DHIS2 du mois précédent et expliquez chaque valeur écartée.',
    link: { to: '/interoperabilite', label: 'Ouvrir l’interopérabilité' },
    quiz: [
      q('Que faites-vous avant d’envoyer le rapport du mois à DHIS2 ?', ['Une simulation', 'Une remise à zéro', 'Rien, l’envoi se corrige tout seul'], 0, 'DHIS2 vérifie alors sans rien enregistrer.'),
      q('Quels résultats partent vers VLSM ?', ['Tous les résultats saisis', 'Les NFS validées', 'Les charges virales et EID validées'], 2, 'Un résultat non validé n’est jamais transmis.'),
      q('Un résultat est signalé incomplet. Que manque-t-il souvent ?', ['Le tarif', 'L’identifiant externe du patient', 'Le logo'], 1, 'N° TARV ou code de l’enfant.'),
      q('Un résultat déjà envoyé est corrigé.', ['Il faut le renvoyer', 'VLSM le devine', 'On ne peut plus rien faire'], 0, 'Il revient dans la liste d’envoi.'),
      q('Que signifie la colonne « Écartés » ?', ['Les patients absents', 'Les envois réussis', 'Les résultats qui n’ont pas pu être classés'], 2, 'Il faut en comprendre la cause avant d’envoyer.'),
    ],
  },
  {
    id: 'finance',
    version: 1,
    title: 'Finance et comptabilité',
    minutes: 30,
    roles: ['COMPTABLE'],
    steps: [
      { title: 'Opérations de caisse', items: ['Dépenses et entrées demandent une rubrique, un montant, un bénéficiaire et un objet.', 'Une opération en espèces exige une session de caisse ouverte à votre nom.'] },
      { title: 'Rapports et états', items: ['Journal de caisse, rapport financier et états comptables se sortent en CDF ou en USD, en PDF ou en Excel.', 'Les recettes sont comptées à l’encaissement : une facture impayée n’y figure pas.'] },
      { title: 'Écritures et clôture', items: ['Les encaissements, rétrocessions, dépenses et écarts sont comptabilisés automatiquement.', 'Une écriture manuelle doit être équilibrée. Elle ne se modifie pas : on la contre-passe.', 'Avant la clôture du mois, vérifiez qu’aucun document n’est en attente.'] },
    ],
    warning: 'Après la clôture d’un mois, seul l’administrateur peut le rouvrir.',
    practice: 'Enregistrez une dépense d’essai, imprimez le bon, puis retrouvez son écriture dans le journal général.',
    link: { to: '/finance', label: 'Ouvrir la finance' },
    quiz: [
      q('Une facture n’est pas payée. Figure-t-elle dans les recettes ?', ['Oui, en entier', 'Oui, à moitié', 'Non'], 2, 'Les recettes sont comptées à l’encaissement.'),
      q('Une écriture manuelle est fausse.', ['Vous la contre-passez', 'Vous la supprimez', 'Vous modifiez le montant'], 0, 'Les écritures ne se modifient pas.'),
      q('Le débit est de 50 000 et le crédit de 45 000.', ['L’écriture passe avec un avertissement', 'L’écriture est refusée', 'SmartLIS ajoute la différence'], 1, 'Le débit doit être égal au crédit.'),
      q('Faut-il ressaisir les encaissements en comptabilité ?', ['Non, ils sont comptabilisés automatiquement', 'Oui, chaque soir', 'Oui, en dollars seulement'], 0, 'Une ressaisie compterait la recette deux fois.'),
      q('Qui peut rouvrir un mois clôturé ?', ['Le comptable', 'La caisse', 'L’administrateur'], 2, 'La réouverture reste exceptionnelle.'),
    ],
  },
  {
    id: 'paie',
    version: 1,
    title: 'Paie et primes des agents',
    minutes: 20,
    roles: ['COMPTABLE', 'DIRECTION'],
    steps: [
      { title: 'Préparer', items: ['Vérifiez les agents et leur pourcentage : le total ne dépasse pas 100 %.', 'Enregistrez les avances et prêts à retenir avant de préparer le mois.'] },
      { title: 'Calculer', items: ['Prime = enveloppe du mois × pourcentage de l’agent.', 'Les absences, les sanctions et les avances sont ensuite déduites.'] },
      { title: 'Clôturer', items: ['Contrôlez l’état avec une seconde personne avant de clôturer.', 'Imprimez les bulletins et l’état, puis enregistrez l’argent versé dans Finance et comptabilité.', 'Les cotisations et impôts ne sont pas calculés par SmartLIS.'] },
    ],
    warning: 'La clôture d’une paie est définitive. Une erreur se corrige sur le mois suivant.',
    practice: 'Préparez un mois d’essai avec une enveloppe de 1 000 000 CDF, un agent à 12,5 % et 2 jours d’absence sur 26.',
    link: { to: '/paie', label: 'Ouvrir la paie' },
    quiz: [
      q('Enveloppe de 1 000 000 CDF, agent à 12,5 %. Quelle est sa prime ?', ['12 500 CDF', '125 000 CDF', '1 250 000 CDF'], 1, '1 000 000 × 12,5 % = 125 000 CDF, avant déductions.'),
      q('Une erreur est trouvée après la clôture.', ['Elle se corrige sur le mois suivant', 'On rouvre la paie', 'On change le pourcentage de l’ancien mois'], 0, 'La clôture est définitive.'),
      q('SmartLIS calcule-t-il la CNSS et l’IPR ?', ['Oui, les deux', 'La CNSS seulement', 'Non'], 2, 'Ces calculs se font en dehors de SmartLIS.'),
      q('La paie passe-t-elle une écriture comptable ?', ['Non : l’argent versé s’enregistre en dépense', 'Oui, à la clôture', 'Oui, à l’impression'], 0, 'Utilisez la rubrique « Salaires et primes ».'),
      q('Quel total de pourcentages est refusé ?', ['80 %', '100 %', '110 %'], 2, 'On ne peut pas distribuer plus que l’enveloppe.'),
    ],
  },
  {
    id: 'administration',
    version: 1,
    title: 'Administrer SmartLIS',
    minutes: 40,
    roles: ['ADMIN'],
    steps: [
      { title: 'Comptes', items: ['Un compte par personne, avec les seuls rôles et services nécessaires, après la formation.', 'Remettez le mot de passe temporaire en main propre.', 'Désactivez le compte le jour du départ de l’agent. Gardez au moins deux administrateurs.'] },
      { title: 'Catalogue et réglages', items: ['Un tarif, une unité, une valeur de référence ou un seuil critique ne se change qu’avec une demande écrite et une seconde relecture.', 'Une valeur de référence modifiée s’applique aux échantillons reçus ensuite.', 'La fiche complémentaire d’un examen ouvre celui-ci au Data clerk et retire le nom du bon.'] },
      { title: 'Continuité', items: ['Contrôlez chaque semaine la dernière sauvegarde et la copie hors du serveur.', 'Prévenez les services avant une mise à jour et vérifiez SmartLIS après.', 'La remise à zéro est interdite sur un laboratoire en activité.'] },
    ],
    warning: 'Vous pouvez arrêter tout le laboratoire avec un mauvais réglage : un changement à la fois, avec une trace écrite.',
    practice: 'Sur le serveur d’essai, créez un compte Technicien limité à un service, connectez-vous avec, puis désactivez-le.',
    link: { to: '/utilisateurs', label: 'Ouvrir les utilisateurs' },
    quiz: [
      q('Un agent quitte le laboratoire aujourd’hui.', ['Vous désactivez son compte aujourd’hui', 'Vous donnez son compte à son remplaçant', 'Vous attendez la fin du mois'], 0, 'Le remplaçant reçoit son propre compte.'),
      q('Un clinicien demande par téléphone de changer un seuil critique.', ['Vous le changez tout de suite', 'Vous refusez définitivement', 'Vous demandez une fiche approuvée par le biologiste responsable'], 2, 'Un seuil influence les alertes de tous les patients.'),
      q('Quand utiliser la remise à zéro ?', ['Chaque année', 'À la fin d’une période d’essai, avec accord écrit et sauvegarde', 'Quand la base devient lente'], 1, 'Elle retire les patients, les demandes et les résultats.'),
      q('Combien d’administrateurs actifs faut-il au minimum ?', ['Deux', 'Un', 'Tous les chefs de service'], 0, 'Un seul administrateur absent bloquerait la gestion des comptes.'),
      q('Où doit se trouver une copie des sauvegardes ?', ['Seulement sur le serveur', 'Dans la messagerie de l’administrateur', 'Hors du serveur'], 2, 'Une panne ou un vol du serveur détruirait tout le reste.'),
    ],
  },
];
