/**
 * English messages: the reference catalogue. One JSON file per
 * namespace, so pages can be translated independently; the namespace
 * name here is the one `getTranslations` / `useTranslations` take.
 *
 * Its shape is the `Messages` type next-intl checks keys against
 * (`next-intl.d.ts`), and the shape the French catalogue must match.
 */
import accessRequest from './en/accessRequest.json';
import activityReport from './en/activityReport.json';
import admin from './en/admin.json';
import adminSettings from './en/adminSettings.json';
import adminUsers from './en/adminUsers.json';
import annotate from './en/annotate.json';
import auditTrail from './en/auditTrail.json';
import campaign from './en/campaign.json';
import catalog from './en/catalog.json';
import catalogNew from './en/catalogNew.json';
import common from './en/common.json';
import dashboard from './en/dashboard.json';
import dataset from './en/dataset.json';
import dicomViewer from './en/dicomViewer.json';
import evaluation from './en/evaluation.json';
import evaluationDeclare from './en/evaluationDeclare.json';
import evaluationMethods from './en/evaluationMethods.json';
import evaluationReview from './en/evaluationReview.json';
import evaluationSubmission from './en/evaluationSubmission.json';
import evaluationSubmit from './en/evaluationSubmit.json';
import evaluationTasks from './en/evaluationTasks.json';
import evidenceSummary from './en/evidenceSummary.json';
import footer from './en/footer.json';
import header from './en/header.json';
import heldImages from './en/heldImages.json';
import help from './en/help.json';
import home from './en/home.json';
import languageSwitch from './en/languageSwitch.json';
import modelCardForm from './en/modelCardForm.json';
import models from './en/models.json';
import provenance from './en/provenance.json';
import publish from './en/publish.json';
import settings from './en/settings.json';
import signIn from './en/signIn.json';
import toolsetForm from './en/toolsetForm.json';
import toolsets from './en/toolsets.json';
import useCase from './en/useCase.json';
import verify from './en/verify.json';

const en = {
  AccessRequest: accessRequest,
  ActivityReport: activityReport,
  Admin: admin,
  AdminSettings: adminSettings,
  AdminUsers: adminUsers,
  Annotate: annotate,
  AuditTrail: auditTrail,
  Campaign: campaign,
  Catalog: catalog,
  CatalogNew: catalogNew,
  Common: common,
  Dashboard: dashboard,
  Dataset: dataset,
  DicomViewer: dicomViewer,
  Evaluation: evaluation,
  EvaluationDeclare: evaluationDeclare,
  EvaluationMethods: evaluationMethods,
  EvaluationReview: evaluationReview,
  EvaluationSubmission: evaluationSubmission,
  EvaluationSubmit: evaluationSubmit,
  EvaluationTasks: evaluationTasks,
  EvidenceSummary: evidenceSummary,
  Footer: footer,
  Header: header,
  HeldImages: heldImages,
  Help: help,
  Home: home,
  LanguageSwitch: languageSwitch,
  ModelCardForm: modelCardForm,
  Models: models,
  Provenance: provenance,
  Publish: publish,
  Settings: settings,
  SignIn: signIn,
  ToolsetForm: toolsetForm,
  Toolsets: toolsets,
  UseCase: useCase,
  Verify: verify,
};

export type Messages = typeof en;
export default en;
